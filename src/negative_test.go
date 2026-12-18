package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestUpstreamRejects(t *testing.T) {
	marker := random(24)
	for _, text := range []string{"   ", "not-json", `{"kind":"clarify","question":"secret","api_key":"unexpected"}`, fmt.Sprintf(`{"kind":"clarify","question":"%s"}`, marker)} {
		c := prepare(deepseek(), createInput("example"), marker, nil, evidence{})
		raw, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"finish_reason": "stop", "message": map[string]any{"content": text}}}})
		tr := transport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(raw))}, nil
		})
		a, _, e := (upstream{&http.Client{Transport: tr}}).generate(context.Background(), c)
		check(t, e == invalid && a.Question == "")
	}
}
func TestMountExpiry(t *testing.T) {
	s, _, now := newTest(t)
	h := s.api()
	a := token(t, s)
	id := rid()
	old := call(t, h, s.Origin, "/v1/generations", a, id, createInput("site"), 200)
	*now = now.Add(181 * time.Second)
	path := "/v1/generations/" + id + "/outcome"
	wrong := proof(old)
	wrong.Hash = "mismatch"
	check(t, call(t, h, s.Origin, path, a, "", wrong, 409)["code"] == "STALE_ATTEMPT")
	for range 2 {
		check(t, call(t, h, s.Origin, path, a, "", proof(old), 409)["code"] == "RESERVATION_EXPIRED")
	}
	q := call(t, h, s.Origin, "/v1/quota", a, "", nil, 200)
	check(t, q["available"] == float64(3))
}
func TestConsumeRace(t *testing.T) {
	s, _, _ := newTest(t)
	job := task{ID: rid(), Payer: "personal", Subject: "a"}
	must(t, s.begin(job, 0))
	ok := make(chan bool, 8)
	for range 8 {
		go func() { ok <- s.consume("a", job.ID) == nil }()
	}
	count := 0
	for range 8 {
		if <-ok {
			count++
		}
	}
	check(t, count == 1)
}
func TestRepairAndOutcomeRace(t *testing.T) {
	s, _, _ := newTest(t)
	sub, id := "a", rid()
	job := task{ID: id, Subject: sub, Payer: "platform"}
	must(t, s.begin(job, 1000))
	a := &artifact{ID: "first", Hash: "sum"}
	must(t, s.finish(job, a, 400))
	first := evidence{ArtifactID: "first", Hash: "sum", Result: "mounted"}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); _ = s.repair(sub, id, first, 600) }()
	go func() { defer wg.Done(); _ = s.outcome(sub, id, first) }()
	wg.Wait()
	state, e := find(s.db, sub, id)
	must(t, e)
	switch state.State {
	case "committed":
		check(t, state.Attempt == 0)
	case "repairing":
		check(t, state.Attempt == 1)
	default:
		t.Fatal(state.State)
	}
	q, e := s.balance("a")
	must(t, e)
	check(t, q.Available == 2)
}
func TestSentinelNotRetained(t *testing.T) {
	var log bytes.Buffer
	logger := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&log, nil)))
	defer slog.SetDefault(logger)
	s, _, _ := newTest(t)
	a := token(t, s)
	api, keys := s.api(), s.keys()
	id := rid()
	in := createInput("club")
	in.Provider = "deepseek"
	in.Model = deepseek().Name
	g := call(t, api, s.Origin, "/v1/key-intents", a, id, in, 200)
	ticket := call(t, keys, s.KeyOrigin, "/pair", "", "", map[string]any{"code": g["code"]}, 200)["token"].(string)
	marker := random(32)
	call(t, keys, s.KeyOrigin, "/invoke", ticket, "", struct{}{}, 200, marker)
	data := log.String() + fmt.Sprint(s.cache, s.pairs)
	for _, table := range []string{"subjects", "requests", "attempts", "limits"} {
		rows, e := s.db.Query("select * from " + table)
		must(t, e)
		fields, e := rows.Columns()
		must(t, e)
		vals := make([]any, len(fields))
		for i := range vals {
			vals[i] = new(any)
		}
		for rows.Next() {
			must(t, rows.Scan(vals...))
			for _, v := range vals {
				data += fmt.Sprint(*v.(*any))
			}
		}
		must(t, rows.Err())
		rows.Close()
	}
	for _, secret := range []string{marker, ticket, a, g["code"].(string)} {
		check(t, !strings.Contains(data, secret))
	}
}
func TestRateAndBudget(t *testing.T) {
	s, _, _ := newTest(t)
	sub := "one"
	for range 3 {
		must(t, s.allow(sub, 3))
	}
	check(t, s.allow(sub, 3) == fault("RATE_LIMITED"))
	job := task{ID: rid(), Subject: sub, Payer: "platform"}
	must(t, s.begin(job, 100))
	must(t, s.finish(job, nil, 101))
	job.ID = rid()
	check(t, s.begin(job, 1) == fault("BUDGET_EXHAUSTED"))
}

func TestRejectedKeyStopsPolling(t *testing.T) {
	for _, name := range []string{"invalid", "busy"} {
		t.Run(name, func(t *testing.T) {
			s, f, _ := newTest(t)
			api, keys := s.api(), s.keys()
			a, id := token(t, s), rid()
			in := createInput("website")
			in.Provider = "deepseek"
			in.Model = deepseek().Name
			intent := call(t, api, s.Origin, "/v1/key-intents", a, id, in, 200)
			pair := call(t, keys, s.KeyOrigin, "/pair", "", "", map[string]any{"code": intent["code"]}, 200)
			auth := pair["token"].(string)
			status, key := 400, "invalid"
			if name == "busy" {
				status, key = 429, random(24)
				for len(s.slots) < cap(s.slots) {
					s.slots <- struct{}{}
				}
			}
			call(t, keys, s.KeyOrigin, "/invoke", auth, "", struct{}{}, status, key)
			call(t, api, s.Origin, "/v1/generations/"+id, a, "", nil, status)
			call(t, keys, s.KeyOrigin, "/invoke", auth, "", struct{}{}, 410, key)
			check(t, f.count.Load() == 0)
		})
	}
}

func TestRepairReplayMustMatchOriginalArtifact(t *testing.T) {
	s, f, _ := newTest(t)
	api := s.api()
	a, id := token(t, s), rid()
	v := proof(call(t, api, s.Origin, "/v1/generations", a, id, createInput("broken"), 200))
	path := "/v1/generations/" + id + "/repair"
	call(t, api, s.Origin, path, a, "", v, 200)
	v.Hash = "different"
	res := call(t, api, s.Origin, path, a, "", v, 409)
	check(t, res["code"] == "STALE_ATTEMPT" && f.count.Load() == 2)
}

func TestPairCannotExtendDeadline(t *testing.T) {
	s, f, now := newTest(t)
	api, keys := s.api(), s.keys()
	a, id := token(t, s), rid()
	in := createInput("site")
	in.Provider = "deepseek"
	in.Model = deepseek().Name
	g := call(t, api, s.Origin, "/v1/key-intents", a, id, in, 200)
	*now = now.Add(170 * time.Second)
	pair := call(t, keys, s.KeyOrigin, "/pair", "", "", map[string]any{"code": g["code"]}, 200)
	if n, ok := pair["remainingMs"].(float64); !ok || n > 10000 || n <= 0 {
		t.Fatalf("remaining ms=%v", pair["remainingMs"])
	}
	*now = now.Add(11 * time.Second)
	call(t, keys, s.KeyOrigin, "/invoke", pair["token"].(string), "", struct{}{}, 410, random(24))
	check(t, f.count.Load() == 0)
}

func TestKeyPageRevocation(t *testing.T) {
	s, f, _ := newTest(t)
	api, keys := s.api(), s.keys()
	a, id := token(t, s), rid()
	in := createInput("site")
	in.Provider = "deepseek"
	in.Model = deepseek().Name
	g := call(t, api, s.Origin, "/v1/key-intents", a, id, in, 200)
	pair := call(t, keys, s.KeyOrigin, "/pair", "", "", map[string]any{"code": g["code"]}, 200)
	auth := pair["token"].(string)
	call(t, keys, s.KeyOrigin, "/revoke", auth, "", struct{}{}, 200)
	call(t, keys, s.KeyOrigin, "/invoke", auth, "", struct{}{}, 410, random(24))
	call(t, api, s.Origin, "/v1/generations/"+id, a, "", nil, 410)
	check(t, f.count.Load() == 0)
}

func TestFreshIdentityCannotErasePlatformSpend(t *testing.T) {
	s, _, _ := newTest(t)
	api := s.api()
	user := token(t, s)
	id := rid()
	created := call(t, api, s.Origin, "/v1/generations", user, id, createInput("site"), 200)
	v := proof(created)
	v.Result = "failed"
	call(t, api, s.Origin, "/v1/generations/"+id+"/outcome", user, "", v, 200)
	fresh := token(t, s)
	check(t, call(t, api, s.Origin, "/v1/quota", fresh, "", nil, 200)["available"] == float64(3))
	var cost int
	must(t, s.db.QueryRow("SELECT sum(actual) FROM attempts").Scan(&cost))
	check(t, cost == 500)
}

func TestPreviewFailureLog(t *testing.T) {
	var log bytes.Buffer
	logger := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&log, nil)))
	defer slog.SetDefault(logger)
	s, _, _ := newTest(t)
	h, auth := s.api(), token(t, s)
	marker := random(32)
	for _, category := range []string{"Timeout", marker} {
		id := rid()
		v := proof(call(t, h, s.Origin, "/v1/generations", auth, id, createInput("任务看板"), 200))
		v.Result, v.Category = "failed", category
		q := call(t, h, s.Origin, "/v1/generations/"+id+"/outcome", auth, "", v, 200)
		check(t, q["reserved"] == float64(0) && q["used"] == float64(0))
	}
	check(t, strings.Contains(log.String(), `"category":"Timeout"`) && strings.Contains(log.String(), `"category":"RuntimeError"`) && !strings.Contains(log.String(), marker))
}
