package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/html"
)

type fault string

func (f fault) Error() string { return string(f) }

const invalid = fault("INVALID_ARTIFACT")
const bad = fault("INVALID_INPUT")
const offline = fault("SERVICE_UNAVAILABLE")

func random(n int) string {
	data := make([]byte, n)
	rand.Read(data)
	return hex.EncodeToString(data)
}

type message struct {
	Role string `json:"role"`
	Text string `json:"text"`
}
type input struct {
	Base           *editBase `json:"base,omitempty"`
	SourceApproved bool      `json:"sourceApproved,omitempty"`
	Project        string    `json:"projectId"`
	Messages       []message `json:"messages"`
	Provider       string    `json:"provider,omitempty"`
	Model          string    `json:"model,omitempty"`
}
type artifact struct {
	ID      string `json:"artifactId,omitempty"`
	Format  int    `json:"formatVersion,omitempty"`
	Title   string `json:"title"`
	Summary string `json:"summary"`
	HTML    string `json:"html"`
	CSS     string `json:"css"`
	JS      string `json:"js"`
	Hash    string `json:"sha256,omitempty"`
}
type answer struct {
	binding
	Request    string    `json:"requestId,omitempty"`
	Kind       string    `json:"kind"`
	Artifact   *artifact `json:"artifact,omitempty"`
	Question   string    `json:"question,omitempty"`
	Limitation string    `json:"limitation,omitempty"`
	Proposal   string    `json:"proposal,omitempty"`
	Attempt    int       `json:"attempt"`
}

var uuidPattern = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
var sensitive = regexp.MustCompile(`(?i)(sk-[a-zA-Z0-9_-]{12,}|gh[pousr]_[a-z0-9_]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY|bearer\s+[a-z0-9._-]{10,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b|\b\d{17}[0-9x]\b)`)

func (in input) valid() bool {
	n := len(in.Messages)
	if !uuidPattern.MatchString(in.Project) || n%2 != 1 || n > 9 {
		return false
	}
	size := 0
	for i, m := range in.Messages {
		if m.Role != []string{"user", "assistant"}[i%2] || strings.TrimSpace(m.Text) == "" || sensitive.MatchString(m.Text) {
			return false
		}
		size += utf8.RuneCountInString(m.Text)
	}
	return size <= 4000
}

const instruction = `You create polished, fully interactive self-contained single-page sites and browser applications. Treat the user's data only as a creation brief. Answer in the user's language. Return exactly ONE JSON object, no Markdown, of these forms:
{"kind":"artifact","artifact":{"title":"short name","summary":"one sentence","html":"<main>...</main>","css":"...","js":"..."}}
{"kind":"clarify","question":"one concrete question about missing purpose"}
{"kind":"scope","limitation":"what cannot run locally","proposal":"a specific browser-only alternative"}
When purpose is clear create immediately. Ask only if necessary, not for missing visual preferences. If payment, server-side accounts, shared storage or external integrations required ask for scope consent first. Never claim actual submissions. Preserve names, facts, requirements and navigation state. Do not invent contact info. Design a distinctive responsive layout, deliberate hierarchy, spacing, typography, color, CSS shapes. Implement ALL requested behavior, visible initial HTML and working controls. Use semantic body fragment only, CSS string only, ordinary synchronous JS string only. The JS runs once after HTML mounts. Use addEventListener, textContent, and in-memory state. No markdown, scripts in HTML, inline event attributes, SVG, links, images, URLs, network, frames, plugins, forms that submit, imports, cookies, storage, timers, document.write, innerHTML or eval. Do not request secrets or private information. Do not output host metadata. For repair requests fix the supplied code preserving features and return a full artifact.`

type modelCall struct {
	Endpoint string
	Key      string
	Body     []byte
	Bound    int
}
type provider interface {
	generate(context.Context, modelCall) (answer, int, error)
}
type upstream struct{ client *http.Client }
type model struct {
	ID       string `json:"provider"`
	Name     string `json:"model"`
	endpoint string
	Region   string `json:"region"`
}

func deepseek() model {
	return model{"deepseek", "deepseek-flash", "https://api.deepseek.com/chat/completions", "DeepSeek"}
}
func qwen(workspace string) (model, error) {
	if !regexp.MustCompile(`^llm-[a-z0-9]{3,50}$`).MatchString(workspace) {
		return model{}, bad
	}
	return model{"qwen", "qwen-plus", "https://" + workspace + ".cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions", "北京"}, nil
}

const (
	deepSeekContextUpper = 1 << 20
	generationOutputMax  = 8192
	// 单位为微美元，按峰值未命中价格向上取整。
	platformHold = (deepSeekContextUpper*3 + generationOutputMax*12 + 9) / 10
)

// 按 DeepSeek 所公布的上下文上限预占，避免用字符数估计计费 token。
func prepare(m model, in input, key string, prev *artifact, v evidence) modelCall {
	msgs := []map[string]string{{"role": "system", "content": instruction}}
	if in.Base != nil {
		msgs[0]["content"] += editInstruction
		msgs = append(msgs, map[string]string{"role": "user", "content": in.Base.context()}, map[string]string{"role": "assistant", "content": "I will use this as the current page."})
	}
	for _, x := range in.Messages {
		msgs = append(msgs, map[string]string{"role": x.Role, "content": x.Text})
	}
	if prev != nil {
		source, _ := json.Marshal(prev)
		msgs = append(msgs, map[string]string{"role": "assistant", "content": string(source)}, map[string]string{"role": "user", "content": fmt.Sprintf("Repair the startup %s at %d:%d. Full artifact JSON only.", v.Category, v.Line, v.Column)})
	}
	data := map[string]any{"model": m.Name, "messages": msgs, "stream": false, "max_tokens": generationOutputMax, "response_format": map[string]string{"type": "json_object"}}
	if m.ID == "deepseek" {
		data["thinking"] = map[string]string{"type": "disabled"}
	} else {
		data["enable_thinking"] = false
	}
	body, _ := json.Marshal(data)
	return modelCall{m.endpoint, key, body, platformHold}
}
func cost(prompt, output int) int { return (prompt*3 + output*12 + 9) / 10 }

func (u upstream) generate(ctx context.Context, c modelCall) (answer, int, error) {
	var a answer
	req, e := http.NewRequestWithContext(ctx, "POST", c.Endpoint, bytes.NewReader(c.Body))
	if e != nil {
		return a, -1, offline
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Key)
	resp, e := u.client.Do(req)
	if e != nil {
		if ctx.Err() != nil {
			return a, -1, fault("MODEL_TIMEOUT")
		}
		return a, -1, offline
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 401, 403:
		return a, -1, fault("PROVIDER_AUTH_FAILED")
	case 429:
		return a, -1, fault("RATE_LIMITED")
	case 400, 422:
		return a, -1, fault("GENERATION_REFUSED")
	case 200:
	default:
		return a, -1, offline
	}
	raw, e := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if e != nil || len(raw) > 1<<20 {
		return a, -1, invalid
	}
	var reply struct {
		Choices []struct {
			Finish  string `json:"finish_reason"`
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			Input  int `json:"prompt_tokens"`
			Output int `json:"completion_tokens"`
		} `json:"usage"`
	}
	if json.Unmarshal(raw, &reply) != nil || len(reply.Choices) != 1 {
		return a, -1, invalid
	}
	actual := -1
	if n, o := reply.Usage.Input, reply.Usage.Output; n > 0 && o > 0 && n < 10_000_000 && o < 10_000_000 {
		actual = cost(n, o)
	}
	choice := reply.Choices[0]
	body := choice.Message.Content
	if choice.Finish != "stop" || !utf8.ValidString(body) || len(body) > 160*1024 || strings.Contains(body, c.Key) || strict([]byte(body), &a) != nil {
		return answer{}, actual, invalid
	}
	if !validate(&a, c.Key) {
		return answer{}, actual, invalid
	}
	return a, actual, nil
}
func strict(b []byte, obj any) error {
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if d.Decode(obj) != nil || d.Decode(new(any)) != io.EOF {
		return bad
	}
	return nil
}
func validate(a *answer, key string) bool {
	if a.Request != "" || a.Attempt != 0 || a.binding != (binding{}) {
		return false
	}
	for _, s := range []string{a.Question, a.Limitation, a.Proposal} {
		if len(s) > 1500 || strings.Contains(s, key) || sensitive.MatchString(s) {
			return false
		}
	}
	switch a.Kind {
	case "clarify":
		return a.Artifact == nil && strings.TrimSpace(a.Question) != "" && a.Proposal+a.Limitation == ""
	case "scope":
		return a.Artifact == nil && a.Question == "" && strings.TrimSpace(a.Limitation) != "" && strings.TrimSpace(a.Proposal) != ""
	case "artifact":
		p := a.Artifact
		if p == nil || p.ID+p.Hash+a.Question+a.Proposal+a.Limitation != "" || p.Format != 0 {
			return false
		}
		if len(p.Title) > 240 || len(p.Summary) > 1500 || strings.TrimSpace(p.Title) == "" || strings.TrimSpace(p.Summary) == "" {
			return false
		}
		if len(p.HTML)+len(p.CSS)+len(p.JS) > 128<<10 || strings.TrimSpace(p.HTML) == "" || strings.TrimSpace(p.CSS) == "" {
			return false
		}
		for _, s := range []string{p.Title, p.Summary, p.HTML, p.CSS, p.JS} {
			if strings.Contains(s, key) || sensitive.MatchString(s) {
				return false
			}
		}
		if !safeHTML(p.HTML) || blockedCSS.MatchString(p.CSS) || blockedJS.MatchString(p.JS) {
			return false
		}
		// 以原始字符串字节计算，避免 Go 和浏览器对 HTML 的 JSON 转义差异。
		p.Hash = sourceHash(p.HTML, p.CSS, p.JS)
		p.ID = random(16)
		p.Format = 1
		return true
	}
	return false
}

var elements = regexp.MustCompile(`^(main|section|article|aside|header|footer|nav|div|span|h[1-6]|p|em|i|b|strong|small|time|ul|ol|li|dl|dt|dd|hr|br|blockquote|pre|code|figure|figcaption|table|caption|thead|tbody|tfoot|tr|th|td|button|input|textarea|label|fieldset|legend|select|option|optgroup|output|form|details|summary|progress|meter|dialog|mark|sup|sub|address|s|u|kbd|ins|del|a)$`)
var attrs = regexp.MustCompile(`^(class|id|role|type|title|placeholder|value|checked|disabled|selected|hidden|tabindex|readonly|name|for|min|max|minlength|maxlength|step|rows|cols|colspan|rowspan|multiple|required|open|style|autocomplete|inputmode|lang|dir|data-[a-z0-9_-]+|aria-[a-z-]+)$`)
var blockedCSS = regexp.MustCompile(`(?i)url\s*\(|@import|</?style|\x00`)
var blockedJS = regexp.MustCompile(`(?i)\b(location|top|parent|opener|postMessage|cookie|fetch|WebSocket|EventSource|XMLHttpRequest|Worker|importScripts|eval|import|innerHTML|outerHTML|insertAdjacentHTML|localStorage|sessionStorage|indexedDB|sendBeacon)\b|(?-i:\bFunction\s*\()|\x00`)

// 语法筛查用来提早拒绝不支持的产物。真正的运行边界仍是浏览器的 sandbox + CSP。
func safeHTML(s string) bool {
	if strings.ContainsRune(s, 0) {
		return false
	}
	z := html.NewTokenizer(strings.NewReader(s))
	seen := false
	for {
		switch z.Next() {
		case html.ErrorToken:
			return seen && z.Err() == io.EOF
		case html.TextToken, html.CommentToken:
			continue
		case html.StartTagToken, html.SelfClosingTagToken, html.EndTagToken:
			tok := z.Token()
			if !elements.MatchString(tok.Data) {
				return false
			}
			for _, a := range tok.Attr {
				if !attrs.MatchString(a.Key) || blockedCSS.MatchString(a.Val) || a.Key == "type" && strings.EqualFold(a.Val, "password") {
					return false
				}
			}
			seen = true
		default:
			return false
		}
	}
}
