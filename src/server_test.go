package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func must(t *testing.T, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}
func check(t *testing.T, ok bool) {
	t.Helper()
	if !ok {
		t.Fatal("assertion failed")
	}
}
func newTest(t *testing.T) (*server, *fixture, *time.Time) {
	t.Helper()
	now := time.Date(2026, 12, 14, 23, 59, 55, 0, china)
	l, e := openLedger(filepath.Join(t.TempDir(), "test.db"), func() time.Time { return now })
	must(t, e)
	t.Cleanup(func() { l.db.Close() })
	q, e := qwen("llm-local")
	must(t, e)
	f := &fixture{}
	s := newServer(config{Origin: "https://studio.example", KeyOrigin: "https://keys.example", Secret: random(32), PlatformKey: random(32), Models: []model{deepseek(), q}}, l, f)
	return s, f, &now
}
func rid() string {
	return random(4) + "-" + random(2) + "-" + random(2) + "-" + random(2) + "-" + random(6)
}
func call(t *testing.T, h http.Handler, origin, path, token, id string, obj any, status int, key ...string) map[string]any {
	t.Helper()
	body, e := json.Marshal(obj)
	must(t, e)
	method := "POST"
	if obj == nil {
		method = "GET"
	}
	r := httptest.NewRequest(method, origin+path, bytes.NewReader(body))
	r.Header.Set("Origin", origin)
	r.Header.Set("Content-Type", "application/json")
	if id != "" {
		r.Header.Set("Idempotency-Key", id)
	}
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	if len(key) > 0 {
		r.Header.Set("X-Provider-Key", key[0])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("%s wanted %d got %d", path, status, w.Code)
	}
	if len(key) > 0 && strings.Contains(w.Body.String(), key[0]) {
		t.Fatal("credential echoed")
	}
	var result map[string]any
	if w.Body.Len() > 0 && w.Header().Get("Content-Type") == "application/json" {
		must(t, json.Unmarshal(w.Body.Bytes(), &result))
	}
	return result
}
func token(t *testing.T, s *server) string {
	h := s.api()
	cred := call(t, h, s.Origin, "/v1/identities", "", "", struct{}{}, 200)["credential"].(string)
	return call(t, h, s.Origin, "/v1/sessions", cred, "", struct{}{}, 200)["token"].(string)
}
func createInput(text string) input {
	return input{Project: rid(), Messages: []message{{"user", text}}}
}
func proof(out map[string]any) evidence {
	a := out["artifact"].(map[string]any)
	return evidence{ArtifactID: a["artifactId"].(string), Hash: a["sha256"].(string), Attempt: int(out["attempt"].(float64)), Result: "mounted", Category: "ReferenceError", Line: 2}
}

func TestGenerationRepair(t *testing.T) {
	s, f, now := newTest(t)
	h := s.api()
	a, b := token(t, s), token(t, s)
	id := rid()
	in := createInput("broken")
	base := "/v1/generations"
	url := base + "/" + id
	res := call(t, h, s.Origin, base, a, id, in, 200)
	v := proof(res)
	call(t, h, s.Origin, base, a, id, in, 200)
	call(t, h, s.Origin, base, a, id, createInput("other"), 409)
	call(t, h, s.Origin, url, b, "", nil, 409)
	call(t, h, s.Origin, url+"/outcome", b, "", v, 409)
	check(t, f.count.Load() == 1)
	*now = now.Add(10 * time.Second)
	fixed := call(t, h, s.Origin, url+"/repair", a, "", v, 200)
	call(t, h, s.Origin, url+"/repair", a, "", v, 200)
	call(t, h, s.Origin, url+"/outcome", a, "", v, 409)
	ok := proof(fixed)
	check(t, ok.Attempt == 1)
	for range 2 {
		q := call(t, h, s.Origin, url+"/outcome", a, "", ok, 200)
		check(t, q["available"] == float64(3))
	}
	check(t, f.count.Load() == 2)
	var days int
	must(t, s.db.QueryRow("select count(distinct day) from attempts").Scan(&days))
	check(t, days == 2)
	var state string
	must(t, s.db.QueryRow("select state from requests").Scan(&state))
	check(t, state == "committed")
	call(t, h, s.Origin, "/v1/quota", a, "", nil, 200)
	call(t, h, s.Origin, "/v1/providers", a, "", nil, 200)
	call(t, h, s.Origin, "/healthz", "", "", nil, 200)
	*now = now.Add(time.Hour)
	s.sweep()
	must(t, s.clean())
	call(t, h, s.Origin, "/v1/quota", a, "", nil, 401)
}
func TestFailureBranches(t *testing.T) {
	for _, item := range []struct {
		text   string
		status int
	}{
		{"timeout", 504}, {"policy", 502}, {"真实支付", 200}, {"帮我做一个网站", 200}, {" ", 400}, {"sk-" + random(18), 400},
	} {
		s, _, _ := newTest(t)
		h := s.api()
		a := token(t, s)
		call(t, h, s.Origin, "/v1/generations", a, rid(), createInput(item.text), item.status)
		check(t, call(t, h, s.Origin, "/v1/quota", a, "", nil, 200)["available"] == float64(3))
	}
	s, _, _ := newTest(t)
	h := s.api()
	a := token(t, s)
	call(t, h, "https://other.example", "/v1/generations", a, rid(), createInput("ok"), 403)
	call(t, h, s.Origin, "/v1/generations", a, rid(), map[string]string{"key": "no"}, 400)
	call(t, h, s.Origin, "/v1/generations", a, rid(), createInput(strings.Repeat("x", 33000)), 413)
	call(t, h, s.Origin, "/v1/sessions", "wrong", "", struct{}{}, 401)
	s.PlatformKey = ""
	call(t, h, s.Origin, "/v1/generations", a, rid(), createInput("ok"), 503)
}

func TestPersonalKey(t *testing.T) {
	for _, which := range []string{"deepseek", "qwen", "cancel", "expired", "invalid", "disabled"} {
		t.Run(which, func(t *testing.T) {
			s, f, now := newTest(t)
			api, keys := s.api(), s.keys()
			a := token(t, s)
			id := rid()
			m := s.Models[0]
			if which == "qwen" {
				m = s.Models[1]
			}
			in := createInput("阅读")
			in.Provider = m.ID
			in.Model = m.Name
			if which == "disabled" {
				in.Provider = "other"
				call(t, api, s.Origin, "/v1/key-intents", a, id, in, 403)
				return
			}
			grant := call(t, api, s.Origin, "/v1/key-intents", a, id, in, 200)
			code := map[string]any{"code": grant["code"]}
			if which == "cancel" {
				call(t, api, s.Origin, "/v1/key-intents/"+id+"/cancel", a, "", struct{}{}, 200)
			}
			if which == "expired" {
				*now = now.Add(181 * time.Second)
				s.sweep()
			}
			if which == "cancel" || which == "expired" {
				call(t, keys, s.KeyOrigin, "/pair", "", "", code, 410)
				return
			}
			call(t, keys, s.KeyOrigin, "/", "", "", nil, 200)
			call(t, keys, s.KeyOrigin, "/key.js", "", "", nil, 200)
			ticket := call(t, keys, s.KeyOrigin, "/pair", "", "", code, 200)["token"].(string)
			call(t, keys, s.KeyOrigin, "/pair", "", "", code, 410)
			k := random(24)
			if which == "invalid" {
				call(t, keys, s.KeyOrigin, "/invoke", ticket, "", struct{}{}, 400, "short")
				return
			}
			call(t, keys, s.KeyOrigin, "/invoke", ticket, "", struct{}{}, 200, k)
			call(t, keys, s.KeyOrigin, "/invoke", ticket, "", struct{}{}, 410, k)
			result := call(t, api, s.Origin, "/v1/generations/"+id, a, "", nil, 200)
			data, _ := json.Marshal(result)
			check(t, !bytes.Contains(data, []byte(k)))
			call(t, api, s.Origin, "/v1/generations/"+id+"/repair", a, "", proof(result), 409)
			check(t, call(t, api, s.Origin, "/v1/quota", a, "", nil, 200)["available"] == float64(3))
			var n int
			must(t, s.db.QueryRow("SELECT count(*) FROM attempts").Scan(&n))
			check(t, n == 0 && f.count.Load() == 1)
		})
	}
}

func TestAdmissionRaces(t *testing.T) {
	for _, tc := range []struct {
		name                         string
		initial, amount, bound, want int
	}{
		{"three slots", 0, 0, 1, 3}, {"one call left", 99, 0, 1, 1}, {"budget", 1, 990000, 10000, 1}, {"too much", 1, 990000, 10001, 0}, {"full", 100, 0, 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, _, now := newTest(t)
			for i := 0; i < tc.initial; i++ {
				_, e := s.db.Exec("insert into attempts values('other',?,0,?,?,NULL)", i, now.Format(time.DateOnly), tc.amount)
				must(t, e)
			}
			var wg sync.WaitGroup
			var ok atomic.Int32
			for range 14 {
				wg.Add(1)
				go func() {
					defer wg.Done()
					e := s.begin(task{Subject: "a", Payer: "platform", ID: rid()}, tc.bound)
					if e == nil {
						ok.Add(1)
					} else if e != fault("PERSONAL_QUOTA_EXHAUSTED") && e != fault("BUDGET_EXHAUSTED") {
						t.Errorf("admission %v", e)
					}
				}()
			}
			wg.Wait()
			q, e := s.balance("a")
			must(t, e)
			check(t, int(ok.Load()) == tc.want && q.Reserved == tc.want)
			*now = now.Add(181 * time.Second)
			q, e = s.balance("a")
			must(t, e)
			check(t, q.Reserved == 0)
		})
	}
}
func TestCrash(t *testing.T) {
	db := filepath.Join(t.TempDir(), "crash.db")
	l, e := openLedger(db, time.Now)
	must(t, e)
	must(t, l.sanity())
	job := task{Payer: "platform", ID: rid(), Subject: "a"}
	must(t, l.begin(job, budget))
	must(t, l.db.Close())
	l, e = openLedger(db, time.Now)
	must(t, e)
	defer l.db.Close()
	q, e := l.balance("a")
	must(t, e)
	check(t, q.Reserved == 0 && !q.Platform)
	check(t, l.begin(job, 1) == fault("DUPLICATE"))
	job.ID = rid()
	check(t, l.begin(job, 1) == fault("BUDGET_EXHAUSTED"))
}

func TestUnknownPlatformChargesKeepWorstCaseHold(t *testing.T) {
	s, _, _ := newTest(t)
	call := prepare(deepseek(), createInput("创建"), "", nil, evidence{})
	check(t, call.Bound == 324404)
	for range 3 {
		job := task{Payer: "platform", ID: rid(), Subject: "a"}
		must(t, s.begin(job, call.Bound))
		must(t, s.finish(job, nil, -1))
	}
	q, e := s.balance("a")
	must(t, e)
	check(t, q.Available == 3 && !q.Platform)
	check(t, s.begin(task{Payer: "platform", ID: rid(), Subject: "a"}, call.Bound) == fault("BUDGET_EXHAUSTED"))
}

type transport func(*http.Request) (*http.Response, error)

func (fn transport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func TestUpstream(t *testing.T) {
	for _, code := range []int{200, 401, 429, 400, 500} {
		m := deepseek()
		key := random(32)
		c := prepare(m, createInput("test"), key, nil, evidence{})
		client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
			check(t, bearer(r) == key && r.URL.String() == m.endpoint && !bytes.Contains(c.Body, []byte(key)))
			body := `{"choices":[{"finish_reason":"stop","message":{"content":"{\"kind\":\"clarify\",\"question\":\"What?\"}"}}],"usage":{"prompt_tokens":2000,"completion_tokens":4000}}`
			return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
		})}
		out, n, e := (upstream{client}).generate(context.Background(), c)
		if code == 200 {
			must(t, e)
			check(t, n == 5400 && out.Kind == "clarify")
		} else {
			check(t, e != nil)
		}
	}
}
func TestValidation(t *testing.T) {
	for _, x := range []string{"<script></script>", "<a href='x'>link</a>", "<object>", "<input type=password>", "<div onclick='x'>", "<img>", "text"} {
		check(t, !safeHTML(x))
	}
	for _, x := range []string{"<main>test</main>", "<p class='x'></p>"} {
		check(t, safeHTML(x))
	}
	for _, x := range []string{"parent.x", "location.replace('x')", "fetch('x')", "eval('x')"} {
		check(t, blockedJS.MatchString(x))
	}
	k := random(16)
	for _, a := range []answer{{Kind: "unknown"}, {Kind: "clarify", Question: k}, {Kind: "scope"}, {Kind: "artifact", Artifact: &artifact{Title: k}}, {Kind: "clarify", Question: "   "}} {
		check(t, !validate(&a, k))
	}
	_, e := qwen("https://example.com")
	check(t, e != nil)
	t.Setenv("DAMS_EDITS_ENABLED", "1")
	t.Setenv("DAMS_VERIFIED_RATES", "0")
	t.Setenv("DAMS_DB", "test.sqlite")
	t.Setenv("STUDIO_ORIGIN", "https://studio.example")
	t.Setenv("DAMS_SECRET", random(32))
	t.Setenv("KEY_ORIGIN", "https://keys.example")
	t.Setenv("BYOK_APPROVED", "deepseek,qwen")
	t.Setenv("QWEN_WORKSPACE", "llm-test")
	c, e := fromEnv()
	must(t, e)
	check(t, len(c.Models) == 2)
	t.Setenv("BYOK_APPROVED", "other")
	_, e = fromEnv()
	check(t, e != nil)
	check(t, listen("127.0.0.1:0", nil).ReadTimeout > 0)
}
func TestCapOnRepair(t *testing.T) {
	s, f, now := newTest(t)
	api := s.api()
	a := token(t, s)
	for i := 0; i < 99; i++ {
		_, e := s.db.Exec("INSERT INTO attempts VALUES('o',?,0,?,0,NULL)", fmt.Sprint(i), now.Format(time.DateOnly))
		must(t, e)
	}
	id := rid()
	v := proof(call(t, api, s.Origin, "/v1/generations", a, id, createInput("broken"), 200))
	call(t, api, s.Origin, "/v1/generations/"+id+"/repair", a, "", v, 429)
	q := call(t, api, s.Origin, "/v1/quota", a, "", nil, 200)
	check(t, q["reserved"] == float64(0) && f.count.Load() == 1)
}
