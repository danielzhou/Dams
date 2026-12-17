package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestSudokuResponse(t *testing.T) {
	// 合成与现场同结构的响应，保留平台校验、计费和生成标识的真实路径。
	const fields = `"title":"数独","summary":"填入数字","html":"<main><input type='number'></main>","css":"main{display:grid}","js":"document.querySelector('input').focus()"`
	flat := `{"kind":"artifact",` + fields + `}`
	nested := `{"kind":"artifact","artifact":{` + fields + `}}`
	for _, tc := range []struct {
		name, body, finish string
		valid              bool
	}{
		{"nested", nested, "stop", true},
		{"flat", flat, "stop", true},
		{"extra", strings.Replace(flat, "{", `{"extra":1,`, 1), "stop", false},
		{"mixed", strings.Replace(flat, "{", `{"artifact":{},`, 1), "stop", false},
		{"missing JS", strings.Replace(flat, `,"js":"document.querySelector('input').focus()"`, "", 1), "stop", false},
		{"null JS", strings.Replace(flat, `"document.querySelector('input').focus()"`, "null", 1), "stop", false},
		{"metadata", strings.Replace(flat, "{", `{"artifactId":"forged",`, 1), "stop", false},
		{"missing kind", "{" + fields + "}", "stop", false},
		{"wrong kind", strings.Replace(flat, "artifact", "clarify", 1), "stop", false},
		{"truncated", flat, "length", false},
		{"unsafe js", strings.Replace(flat, ".focus()", ".innerHTML='bad'", 1), "stop", false},
		{"navigation", strings.Replace(flat, "document.querySelector", "parent.document.querySelector", 1), "stop", false},
		{"unsafe html", strings.Replace(flat, "<main>", "<main onclick='x'>", 1), "stop", false},
		{"trailing object", flat + "{}", "stop", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := prepare(deepseek(), createInput("给我写个简单的数独吧，最简单的demo我看下。"), random(32), nil, evidence{})
			response, err := json.Marshal(map[string]any{
				"choices": []any{map[string]any{"finish_reason": tc.finish, "message": map[string]string{"content": tc.body}}},
				"usage":   map[string]int{"prompt_tokens": 100, "completion_tokens": 200},
			})
			must(t, err)
			calls := 0
			client := &http.Client{Transport: transport(func(*http.Request) (*http.Response, error) {
				calls++
				return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(response))}, nil
			})}
			result, amount, err := (upstream{client}).generate(context.Background(), c)
			check(t, calls == 1 && amount == cost(100, 200))
			if !tc.valid {
				check(t, err == invalid && result.Artifact == nil)
				return
			}
			must(t, err)
			p := result.Artifact
			check(t, p != nil && p.Title == "数独" && p.Format == 1 && p.ID != "" && p.Hash == sourceHash(p.HTML, p.CSS, p.JS))
		})
	}
}

func TestRepairShowsOnlyModelFields(t *testing.T) {
	previous := &artifact{Title: "数独", Summary: "填入数字", HTML: "<main>test</main>", CSS: "main{}", JS: "broken()", ID: random(16), Format: 1, Hash: random(32)}
	c := prepare(deepseek(), createInput("修复数独"), random(32), previous, evidence{Category: "TypeError", Line: 1, Column: 12})
	var request struct{ Messages []struct{ Content string } }
	must(t, json.Unmarshal(c.Body, &request))
	example := request.Messages[len(request.Messages)-2].Content
	var response answer
	must(t, strict([]byte(example), &response))
	check(t, response.Kind == "artifact" && response.Artifact != nil && response.Artifact.JS == previous.JS)
	check(t, !strings.Contains(example, previous.ID) && !strings.Contains(example, previous.Hash) && !strings.Contains(example, "formatVersion"))
	check(t, previous.Format == 1 && previous.ID != "" && previous.Hash != "")
}

func TestSudokuStartupRepair(t *testing.T) {
	s, _, _ := newTest(t)
	api := s.api()
	token := token(t, s)
	requestID := rid()
	calls := 0
	// 首次脚本启动失败，修复轮模拟供应商返回扁平结构。
	s.engine = upstream{&http.Client{Transport: transport(func(req *http.Request) (*http.Response, error) {
		calls++
		content := `{"kind":"artifact","artifact":{"title":"数独","summary":"填数","html":"<main>数独</main>","css":"main{}","js":"missingFunction()"}}`
		if calls == 2 {
			content = `{"kind":"artifact","title":"数独","summary":"已修复","html":"<main><input></main>","css":"main{}","js":"document.querySelector('input').focus()"}`
		}
		raw, err := json.Marshal(map[string]any{"choices": []any{map[string]any{
			"finish_reason": "stop", "message": map[string]string{"content": content},
		}}})
		must(t, err)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(raw))}, nil
	})}}
	root := "/v1/generations"
	first := call(t, api, s.Origin, root, token, requestID, createInput("给我写个简单的数独吧，最简单的demo我看下。"), 200)
	path := root + "/" + requestID
	fixed := call(t, api, s.Origin, path+"/repair", token, "", proof(first), 200)
	check(t, proof(fixed).Attempt == 1)
	call(t, api, s.Origin, path+"/repair", token, "", proof(first), 200)
	quota := call(t, api, s.Origin, path+"/outcome", token, "", proof(fixed), 200)
	check(t, calls == 2 && quota["used"] == float64(1) && quota["reserved"] == float64(0))
}
