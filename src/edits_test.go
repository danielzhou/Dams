package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func editRequest(text string) input {
	in := createInput(text)
	in.Base = &editBase{VersionID: random(16), Revision: rid(), Title: "周末球局", HTML: club, CSS: theme, JS: clubJS, Hash: sourceHash(club, theme, clubJS)}
	in.SourceApproved = true
	return in
}
func TestEditBoundaries(t *testing.T) {
	for _, c := range []struct {
		name   string
		change func(*input)
		status int
	}{
		{"no consent", func(i *input) { i.SourceApproved = false }, 403},
		{"no base", func(i *input) { i.Base = nil }, 400},
		{"different digest", func(i *input) { i.Base.Hash = "bad" }, 409},
		{"invalid revision", func(i *input) { i.Base.Revision = "" }, 400},
		{"sensitive", func(i *input) { i.Base.Title = "sk-" + random(24) }, 400},
		{"oversize", func(i *input) { i.Base.HTML = strings.Repeat("a", 128<<10) }, 413},
		{"unsupported", func(i *input) {
			i.Base.HTML = "<script></script>"
			i.Base.Hash = sourceHash(i.Base.HTML, i.Base.CSS, i.Base.JS)
		}, 400},
	} {
		t.Run(c.name, func(t *testing.T) {
			s, f, _ := newTest(t)
			api := s.api()
			a := token(t, s)
			in := editRequest("加一场")
			c.change(&in)
			call(t, api, s.Origin, "/v1/edits", a, rid(), in, c.status)
			check(t, f.count.Load() == 0)
			check(t, call(t, api, s.Origin, "/v1/quota", a, "", nil, 200)["reserved"] == float64(0))
		})
	}
}
func TestEditLargeBaseAndReplay(t *testing.T) {
	s, f, _ := newTest(t)
	api := s.api()
	a := token(t, s)
	in := editRequest("增加周三晚场")
	b := in.Base
	b.HTML = "<main>" + strings.Repeat("a", 40000) + "</main>"
	b.Hash = sourceHash(b.HTML, b.CSS, b.JS)
	id := rid()
	call(t, api, s.Origin, "/v1/generations", a, id, in, 413)
	out := call(t, api, s.Origin, "/v1/edits", a, id, in, 200)
	call(t, api, s.Origin, "/v1/edits", a, id, in, 200)
	check(t, out["baseRevision"] == b.Revision && out["baseVersionId"] == b.VersionID && out["projectId"] == in.Project)
	v := proof(out)
	path := "/v1/generations/" + id + "/outcome"
	call(t, api, s.Origin, path, a, "", v, 409)
	v.binding = binding{in.Project, b.VersionID, b.Revision}
	for range 2 {
		q := call(t, api, s.Origin, path, a, "", v, 200)
		check(t, q["available"] == float64(2))
	}
	b.Revision = rid()
	call(t, api, s.Origin, "/v1/edits", a, id, in, 409)
	check(t, f.count.Load() == 1)
}
func TestEditSharedLimits(t *testing.T) {
	s, f, _ := newTest(t)
	api := s.api()
	a := token(t, s)
	for range 3 {
		call(t, api, s.Origin, "/v1/generations", a, rid(), createInput("帮我做一个网站"), 200)
	}
	call(t, api, s.Origin, "/v1/edits", a, rid(), editRequest("改标题"), 429)
	check(t, f.count.Load() == 3)
}

func TestEditTimeoutAndRetry(t *testing.T) {
	s, f, _ := newTest(t)
	api, subject := s.api(), token(t, s)
	in := editRequest("timeout")
	expired := rid()
	out := call(t, api, s.Origin, "/v1/edits", subject, expired, in, 504)
	check(t, out["code"] == "MODEL_TIMEOUT")
	q := call(t, api, s.Origin, "/v1/quota", subject, "", nil, 200)
	check(t, q["available"] == float64(3) && q["reserved"] == float64(0))
	call(t, api, s.Origin, "/v1/edits", subject, expired, in, 504)
	check(t, f.count.Load() == 1)

	in.Messages[0].Text = "增加周三晚场"
	retry := rid()
	out = call(t, api, s.Origin, "/v1/edits", subject, retry, in, 200)
	check(t, out["requestId"] == retry && out["baseRevision"] == in.Base.Revision)
	v := proof(out)
	v.binding = binding{in.Project, in.Base.VersionID, in.Base.Revision}
	q = call(t, api, s.Origin, "/v1/generations/"+retry+"/outcome", subject, "", v, 200)
	check(t, q["used"] == float64(1) && q["reserved"] == float64(0) && f.count.Load() == 2)
}

func TestEditSingleUseKey(t *testing.T) {
	s, f, _ := newTest(t)
	api, keys := s.api(), s.keys()
	a := token(t, s)
	id := rid()
	in := editRequest("增加周三晚场")
	in.Provider = "qwen"
	in.Model = "qwen-plus"
	call(t, api, s.Origin, "/v1/key-intents", a, id, in, 400)
	pair := call(t, api, s.Origin, "/v1/key-intents/edits", a, id, in, 200)
	entry := call(t, keys, s.KeyOrigin, "/pair", "", "", map[string]any{"code": pair["code"]}, 200)
	check(t, entry["sourceBytes"] == float64(in.sourceBytes()) && entry["baseVersionId"] == in.Base.VersionID)
	auth := entry["token"].(string)
	call(t, keys, s.KeyOrigin, "/invoke", auth, "", struct{}{}, 200, random(32))
	call(t, keys, s.KeyOrigin, "/invoke", auth, "", struct{}{}, 410, random(32))
	out := call(t, api, s.Origin, "/v1/generations/"+id, a, "", nil, 200)
	check(t, out["baseRevision"] == in.Base.Revision && f.count.Load() == 1)
	check(t, call(t, api, s.Origin, "/v1/quota", a, "", nil, 200)["available"] == float64(3))
}
func TestEditModelContext(t *testing.T) {
	in := editRequest("改标题")
	key := random(32)
	c := prepare(deepseek(), in, key, nil, evidence{})
	var body struct{ Messages []map[string]string }
	must(t, json.Unmarshal(c.Body, &body))
	check(t, strings.Contains(body.Messages[1]["content"], "周末球局"))
	check(t, body.Messages[len(body.Messages)-1]["content"] == "改标题")
	for _, id := range []string{key, in.Base.VersionID, in.Base.Revision, in.Project} {
		check(t, !strings.Contains(string(c.Body), id))
	}
}

func TestEditRepairMaintainsOriginalBinding(t *testing.T) {
	s, f, _ := newTest(t)
	api := s.api()
	sub, id := token(t, s), rid()
	in := editRequest("broken")
	r := call(t, api, s.Origin, "/v1/edits", sub, id, in, 200)
	root := "/v1/generations/" + id
	old := proof(r)
	call(t, api, s.Origin, root+"/repair", sub, "", old, 409)
	old.binding = binding{in.Project, in.Base.VersionID, in.Base.Revision}
	next := call(t, api, s.Origin, root+"/repair", sub, "", old, 200)
	check(t, next["baseRevision"] == in.Base.Revision && next["attempt"] == float64(1))
	call(t, api, s.Origin, root+"/outcome", sub, "", old, 409)
	v := proof(next)
	v.binding = old.binding
	q := call(t, api, s.Origin, root+"/outcome", sub, "", v, 200)
	check(t, q["used"] == float64(1) && f.count.Load() == 2)
}

func TestDisabledEditsKeepsCreateAvailable(t *testing.T) {
	s, f, _ := newTest(t)
	s.DisableEdits = true
	api := s.api()
	sub := token(t, s)
	check(t, call(t, api, s.Origin, "/healthz", "", "", nil, 200)["editsEnabled"] == false)
	for _, path := range []string{"/v1/edits", "/v1/key-intents/edits"} {
		resp := call(t, api, s.Origin, path, sub, rid(), editRequest("改标题"), 403)
		check(t, resp["code"] == "EDITS_DISABLED")
	}
	check(t, call(t, api, s.Origin, "/v1/providers", sub, "", nil, 200)["editsAvailable"] == false)
	check(t, f.count.Load() == 0)
	call(t, api, s.Origin, "/v1/generations", sub, rid(), createInput("创建"), 200)
	check(t, f.count.Load() == 1)
}
