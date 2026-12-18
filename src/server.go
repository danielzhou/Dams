package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type config struct {
	Limits                                          quotaLimits
	Origin, KeyOrigin, Secret, PlatformKey, Release string
	Models                                          []model
	Demo, DisableEdits                              bool
}
type cacheItem struct {
	t       task
	input   input
	answer  answer
	problem string
	until   time.Time
}
type server struct {
	config
	*ledger
	engine provider
	slots  chan struct{}
	mu     sync.Mutex
	cache  map[string]cacheItem
	pairs  map[string]grant
}

func newServer(cfg config, l *ledger, p provider) *server {
	if cfg.Limits.Projects > 0 && cfg.Limits.Rounds > 0 {
		l.limits = cfg.Limits
	}
	return &server{config: cfg, ledger: l, engine: p, slots: make(chan struct{}, 4), cache: make(map[string]cacheItem), pairs: make(map[string]grant)}
}
func (s *server) digest(label, value string) string {
	mac := hmac.New(sha256.New, []byte(s.Secret))
	mac.Write([]byte(label + "|" + value))
	return hex.EncodeToString(mac.Sum(nil))
}
func (s *server) ticket(id string) string {
	msg := fmt.Sprintf("%s.%d", id, s.clock().Unix()+1800)
	return msg + "." + s.digest("ticket", msg)
}
func (s *server) auth(r *http.Request) (string, error) {
	b := strings.Split(bearer(r), ".")
	if len(b) == 3 && hmac.Equal([]byte(b[2]), []byte(s.digest("ticket", b[0]+"."+b[1]))) {
		var expiry int64
		if _, err := fmt.Sscan(b[1], &expiry); err == nil && expiry > s.clock().Unix() {
			return b[0], nil
		}
	}
	return "", fault("SESSION_EXPIRED")
}
func bearer(r *http.Request) string {
	v, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return ""
	}
	return v
}

var codes = map[fault]int{
	"PROJECT_LIMIT": 429, "ROUND_LIMIT": 429,
	bad: 400, "CONSENT_REQUIRED": 403, "EDITS_DISABLED": 403, "BASE_MISMATCH": 409, "ORIGIN_DENIED": 403, "SESSION_EXPIRED": 401, "LIMIT": 413, "PROVIDER_DISABLED": 403,
	"DUPLICATE": 409, "KEY_CONFLICT": 409, "STALE_ATTEMPT": 409, "RESERVATION_EXPIRED": 409, "IN_PROGRESS": 409, "RESULT_UNAVAILABLE": 409,
	"INTENT_EXPIRED": 410, "GENERATION_REFUSED": 422, "PROVIDER_AUTH_FAILED": 422,
	"RATE_LIMITED": 429, "BUDGET_EXHAUSTED": 429, "PERSONAL_QUOTA_EXHAUSTED": 429,
	invalid: 502, offline: 503, "MODEL_TIMEOUT": 504,
}

func publicErr(e error) fault {
	if errors.Is(e, sql.ErrNoRows) {
		return "RESULT_UNAVAILABLE"
	}
	if f, ok := e.(fault); ok && codes[f] > 0 {
		return f
	}
	return offline
}
func editRoute(r *http.Request) bool {
	return r.Pattern == "POST /v1/edits" || r.Pattern == "POST /v1/key-intents/edits"
}
func read(r *http.Request, dst any) error {
	limit := 32768
	if editRoute(r) {
		limit = 1 << 20
	}
	body, e := io.ReadAll(io.LimitReader(r.Body, int64(limit+1)))
	if e != nil {
		return bad
	}
	if len(body) > limit {
		return fault("LIMIT")
	}
	return strict(body, dst)
}

type endpoint func(*http.Request) (any, error)

func (s *server) wrap(origin string, fn endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Vary", "Origin")
		o := r.Header.Get("Origin")
		if o == origin && origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type,Authorization,Idempotency-Key")
			w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
			if r.Method == "OPTIONS" {
				w.WriteHeader(204)
				return
			}
		} else if !(r.Method == "GET" && o == "") {
			w.WriteHeader(403)
			return
		}
		if r.Method == "POST" && !strings.EqualFold(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]), "application/json") {
			w.WriteHeader(415)
			return
		}
		start := time.Now()
		trace := random(8)
		value, e := fn(r)
		status := 200
		if e != nil {
			reason := publicErr(e)
			status = codes[reason]
			value = map[string]any{"code": reason, "trace": trace, "retryable": status >= 500 || reason == "IN_PROGRESS"}
		}
		slog.Info("request", "trace", trace, "route", r.Pattern, "status", status, "ms", time.Since(start).Milliseconds())
		w.WriteHeader(status)
		if err := json.NewEncoder(w).Encode(value); err != nil {
			slog.Warn("response_write", "trace", trace)
		}
	}
}
func (s *server) source(r *http.Request) string {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	// 仅接受由本机反向代理覆盖的来源字段。
	if net.ParseIP(ip).IsLoopback() && net.ParseIP(r.Header.Get("X-Real-IP")) != nil {
		ip = r.Header.Get("X-Real-IP")
	}
	return s.digest("ip", ip)
}
func (s *server) api() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("OPTIONS /", s.wrap(s.Origin, nil))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if s.db.Ping() != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"release": s.Release, "fixture": s.Demo, "editsEnabled": !s.DisableEdits})
	})
	mux.HandleFunc("POST /v1/identities", s.wrap(s.Origin, s.identify))
	mux.HandleFunc("POST /v1/sessions", s.wrap(s.Origin, s.session))
	private := func(path string, f func(string, *http.Request) (any, error)) {
		mux.HandleFunc(path, s.wrap(s.Origin, func(r *http.Request) (any, error) {
			id, e := s.auth(r)
			if e != nil {
				return nil, e
			}
			return f(id, r)
		}))
	}
	private("GET /v1/quota", func(id string, _ *http.Request) (any, error) { return s.remaining(id) })
	private("GET /v1/providers", func(id string, _ *http.Request) (any, error) {
		return map[string]any{"models": s.Models, "keyOrigin": s.KeyOrigin, "fixture": s.Demo, "editsAvailable": !s.DisableEdits}, nil
	})
	private("POST /v1/generations", s.create)
	private("POST /v1/edits", s.create)
	private("POST /v1/key-intents/edits", s.intent)
	private("POST /v1/generations/{id}/outcome", s.report)
	private("POST /v1/generations/{id}/repair", s.fix)
	private("GET /v1/generations/{id}", func(id string, r *http.Request) (any, error) { return s.result(id, r.PathValue("id")) })
	private("POST /v1/key-intents", s.intent)
	private("POST /v1/key-intents/{id}/cancel", s.cancel)
	return mux
}
func (s *server) identify(r *http.Request) (any, error) {
	if e := s.allow("new:"+s.source(r), 5); e != nil {
		return nil, e
	}
	key := random(32)
	_, e := s.db.Exec("INSERT INTO subjects VALUES(?,?,?)", s.digest("identity", key), random(16), s.clock().Unix())
	return map[string]string{"credential": key}, e
}
func (s *server) session(r *http.Request) (any, error) {
	if e := s.allow("session:"+s.source(r), 30); e != nil {
		return nil, e
	}
	var sub string
	e := s.db.QueryRow("UPDATE subjects SET last_seen=? WHERE digest=? RETURNING id", s.clock().Unix(), s.digest("identity", bearer(r))).Scan(&sub)
	if errors.Is(e, sql.ErrNoRows) {
		return nil, fault("SESSION_EXPIRED")
	}
	if e != nil {
		return nil, e
	}
	q, e := s.remaining(sub)
	return map[string]any{"token": s.ticket(sub), "quota": q, "fixture": s.Demo}, e
}
func (s *server) remaining(sub string) (quota, error) {
	q, e := s.balance(sub)
	q.Platform = q.Platform && s.PlatformKey != ""
	return q, e
}
func (s *server) acquire(sub string, r *http.Request) error {
	if e := s.allow("gen:"+s.source(r), 6); e != nil {
		return e
	}
	// 每分钟按用户主动创建计数。自动修复仍占来源、并发、总次数和费用。
	if !strings.HasSuffix(r.URL.Path, "/repair") {
		bucket := r.Pattern
		if bucket == "POST /v1/edits" {
			bucket = "POST /v1/generations"
		}
		if e := s.allow("sub:"+bucket+":"+sub, 3); e != nil {
			return e
		}
	}
	select {
	case s.slots <- struct{}{}:
		return nil
	default:
		return fault("RATE_LIMITED")
	}
}
func (s *server) parse(sub string, r *http.Request, payer string) (task, input, error) {
	t := task{Subject: sub, ID: r.Header.Get("Idempotency-Key"), Payer: payer}
	var in input
	if editRoute(r) && s.DisableEdits {
		return t, in, fault("EDITS_DISABLED")
	}
	if e := read(r, &in); e != nil {
		return t, in, e
	}
	if !in.valid() || !uuidPattern.MatchString(t.ID) {
		return t, in, bad
	}
	base, err := in.bind(editRoute(r))
	if err != nil {
		return t, in, err
	}
	t.binding = base
	t.QuotaProject = in.Project
	t.LegacySlot = in.LegacySlot
	if payer == "platform" {
		if in.Model != "" || in.Provider != "" {
			return t, in, bad
		}
		in.Provider = "deepseek"
		in.Model = deepseek().Name
	}
	t.Provider = in.Provider
	t.Model = in.Model
	b, _ := json.Marshal(in)
	t.Digest = s.digest("input", string(b))
	return t, in, nil
}
func (s *server) cached(sub, id string) (cacheItem, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, ok := s.cache[sub+id]
	return item, ok && item.until.After(s.clock())
}

// 调用方持有 mu，避免查询在落库与发布结果之间读到空缓存。
func (s *server) rememberLocked(item cacheItem) {
	if len(s.cache) >= 32 {
		var oldest time.Time
		var k string
		for id, x := range s.cache {
			if oldest.IsZero() || x.until.Before(oldest) {
				oldest = x.until
				k = id
			}
		}
		delete(s.cache, k)
	}
	item.until = s.clock().Add(5 * time.Minute)
	s.cache[item.t.Subject+item.t.ID] = item
}
func (s *server) result(sub, id string) (any, error) {
	t, e := find(s.db, sub, id)
	if e != nil {
		return nil, e
	}
	if t.State == "expired" || (t.State == "awaiting_mount" && t.Expires <= s.clock().Unix()) {
		return nil, fault("RESULT_UNAVAILABLE")
	}
	if item, ok := s.cached(sub, id); ok && item.t.Attempt == t.Attempt {
		if t.State == "released" && item.answer.Artifact != nil {
			return nil, fault("RESULT_UNAVAILABLE")
		}
		if item.problem != "" {
			return nil, fault(item.problem)
		}
		return item.answer, nil
	}
	if (t.State == "pairing" || t.State == "running" || t.State == "repairing") && t.Expires > s.clock().Unix() {
		return nil, fault("IN_PROGRESS")
	}
	return nil, fault("RESULT_UNAVAILABLE")
}
func (s *server) create(sub string, r *http.Request) (any, error) {
	t, in, e := s.parse(sub, r, "platform")
	if e != nil {
		return nil, e
	}
	if old, e := find(s.db, sub, t.ID); e == nil {
		if old.Digest != t.Digest || old.Payer != t.Payer {
			return nil, fault("KEY_CONFLICT")
		}
		return s.result(sub, t.ID)
	} else if !errors.Is(e, sql.ErrNoRows) {
		return nil, e
	}
	if s.PlatformKey == "" {
		return nil, offline
	}
	if e = s.acquire(sub, r); e != nil {
		return nil, e
	}
	defer func() { <-s.slots }()
	call := prepare(deepseek(), in, s.PlatformKey, nil, evidence{})
	if len(call.Body) > 1<<20 {
		return nil, fault("LIMIT")
	}
	if e = s.begin(t, call.Bound); e != nil {
		if e == fault("DUPLICATE") {
			return s.result(sub, t.ID)
		}
		return nil, e
	}
	return s.run(r.Context(), t, in, call)
}
func (s *server) run(ctx context.Context, t task, in input, call modelCall) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	call.RequestID = t.ID
	a, amount, e := s.engine.generate(ctx, call)
	if e == fault("PROVIDER_AUTH_FAILED") && t.Payer == "platform" {
		e = offline
	}
	if e != nil || t.Attempt == 1 && a.Artifact == nil {
		if e == nil {
			e = invalid
		}
		a = answer{}
	}
	a.binding = t.binding
	a.Request = t.ID
	a.Attempt = t.Attempt
	record := cacheItem{t: t, answer: a}
	if e != nil {
		record.problem = string(publicErr(e))
	}
	if e == nil && t.Payer == "platform" && t.Attempt == 0 && a.Artifact != nil {
		record.input = in
	}
	s.mu.Lock()
	err := s.finish(t, a.Artifact, amount)
	if err == nil {
		s.rememberLocked(record)
	}
	s.mu.Unlock()
	if err != nil {
		return nil, err
	}
	slog.Info("generation", "id", t.ID, "payer", t.Payer, "attempt", t.Attempt, "provider", t.Provider, "ok", e == nil)
	return a, e
}
func (s *server) report(sub string, r *http.Request) (any, error) {
	var v evidence
	if e := read(r, &v); e != nil {
		return nil, e
	}
	id := r.PathValue("id")
	if e := s.outcome(sub, id, v); e != nil {
		return nil, e
	}
	if v.Result == "failed" {
		// Never log arbitrary frame data, script text or exceptions.
		switch v.Category {
		case "Empty", "Timeout", "BackgroundTimeout", "Navigation", "PolicyError", "SyntaxError", "ReferenceError", "TypeError":
		default:
			v.Category = "RuntimeError"
		}
		slog.Warn("preview_failed", "id", id, "attempt", v.Attempt, "category", v.Category)
	}
	s.mu.Lock()
	if item, ok := s.cache[sub+id]; ok {
		item.input = input{}
		s.cache[sub+id] = item
	}
	s.mu.Unlock()
	return s.remaining(sub)
}
func (s *server) fix(sub string, r *http.Request) (any, error) {
	var v evidence
	if e := read(r, &v); e != nil {
		return nil, e
	}
	id := r.PathValue("id")
	if v.Line < 1 || v.Line > 150000 || v.Column < 0 || v.Column > 150000 || v.Attempt != 0 {
		return nil, bad
	}
	switch v.Category {
	case "SyntaxError", "ReferenceError", "TypeError":
	default:
		return nil, bad
	}
	t, e := find(s.db, sub, id)
	if e != nil {
		return nil, e
	}
	if t.Payer != "platform" || v.binding != t.binding {
		return nil, fault("STALE_ATTEMPT")
	}
	if t.Attempt == 1 {
		// 修复完成后账本保存的是新摘要，只允许原失败产物的相同回执重取结果。
		item, ok := s.cached(sub, id)
		if !ok || item.t.Attempt != 1 {
			if t.State == "repairing" && t.Expires > s.clock().Unix() {
				return nil, fault("IN_PROGRESS")
			}
			return nil, fault("RESULT_UNAVAILABLE")
		}
		if item.t.Artifact != v.ArtifactID || item.t.Hash != v.Hash {
			return nil, fault("STALE_ATTEMPT")
		}
		return s.result(sub, id)
	}
	if !v.matches(t) || t.State != "awaiting_mount" {
		return nil, fault("STALE_ATTEMPT")
	}
	// 只有匹配当前初版的失败事件，才可在拒绝修复时释放个人预占。
	release := func(reason error) (any, error) {
		v.Result = "failed"
		if err := s.outcome(sub, id, v); err != nil {
			return nil, err
		}
		return nil, reason
	}
	if s.DisableEdits && t.BaseRevision != "" {
		return release(fault("EDITS_DISABLED"))
	}
	if s.PlatformKey == "" {
		return release(offline)
	}
	item, ok := s.cached(sub, id)
	if !ok || item.answer.Artifact == nil {
		return release(fault("RESULT_UNAVAILABLE"))
	}
	if e = s.acquire(sub, r); e != nil {
		return release(e)
	}
	defer func() { <-s.slots }()
	call := prepare(deepseek(), item.input, s.PlatformKey, item.answer.Artifact, v)
	if len(call.Body) > 1<<20 {
		return release(fault("LIMIT"))
	}
	if e = s.repair(sub, id, v, call.Bound); e != nil {
		if e == fault("BUDGET_EXHAUSTED") {
			return release(e)
		}
		return nil, e
	}
	t.Attempt = 1
	return s.run(r.Context(), t, item.input, call)
}
