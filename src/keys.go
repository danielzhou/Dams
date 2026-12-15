package main

import (
	_ "embed"
	"net/http"
	"net/url"
	"strings"
	"time"
)

//go:embed keypage/index.html
var keyHTML []byte

//go:embed keypage/key.js
var keyJS []byte

type grant struct {
	t      task
	in     input
	m      model
	until  time.Time
	paired bool
}

func (s *server) sweep() {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.clock()
	for k, v := range s.pairs {
		if !v.until.After(now) {
			delete(s.pairs, k)
		}
	}
	for k, v := range s.cache {
		if !v.until.After(now) {
			delete(s.cache, k)
		}
	}
}
func (s *server) intent(sub string, r *http.Request) (any, error) {
	t, in, e := s.parse(sub, r, "personal")
	if e != nil {
		return nil, e
	}
	if e = s.allow("intent:"+s.source(r), 6); e != nil {
		return nil, e
	}
	for _, m := range s.Models {
		if m.ID != t.Provider || m.Name != t.Model {
			continue
		}
		s.sweep()
		s.mu.Lock()
		defer s.mu.Unlock()
		// 每一份授权意图都可能携带整页源码，除条数外还要限制总字节。
		size := in.sourceBytes()
		for _, other := range s.pairs {
			size += other.in.sourceBytes()
		}
		if len(s.pairs) >= 64 || size > 4<<20 {
			return nil, fault("RATE_LIMITED")
		}
		if e = s.begin(t, 0); e != nil {
			return nil, e
		}
		code := random(16)
		s.pairs[s.digest("pair", code)] = grant{t, in, m, s.clock().Add(180 * time.Second), false}
		return map[string]string{"code": code, "requestId": t.ID}, nil
	}
	return nil, fault("PROVIDER_DISABLED")
}
func (s *server) cancel(sub string, r *http.Request) (any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, g := range s.pairs {
		if g.t.Subject == sub && g.t.ID == r.PathValue("id") {
			delete(s.pairs, k)
			_, err := s.db.Exec("UPDATE requests SET state='released' WHERE subject=? AND id=? AND state='pairing'", sub, g.t.ID)
			return map[string]bool{"cancelled": true}, err
		}
	}
	return nil, fault("INTENT_EXPIRED")
}
func (s *server) pair(r *http.Request) (any, error) {
	if e := s.allow("pair:"+s.source(r), 12); e != nil {
		return nil, e
	}
	var data struct {
		Code string `json:"code"`
	}
	if e := read(r, &data); e != nil {
		return nil, e
	}
	hash := s.digest("pair", data.Code)
	s.mu.Lock()
	defer s.mu.Unlock()
	g, ok := s.pairs[hash]
	if !ok || g.paired || !g.until.After(s.clock()) {
		return nil, fault("INTENT_EXPIRED")
	}
	delete(s.pairs, hash)
	token := random(32)
	g.paired = true
	s.pairs[s.digest("invoke", token)] = g
	dest, _ := url.Parse(g.m.endpoint)
	return map[string]any{"baseVersionId": g.t.BaseVersionID, "sourceBytes": g.in.sourceBytes(), "remainingMs": g.until.Sub(s.clock()).Milliseconds(), "token": token, "messages": g.in.Messages, "model": g.m, "host": dest.Host, "fixture": s.Demo}, nil
}

// 配对票据一经领取就不可重用。参数或容量校验失败也必须结束工作区轮询。
func (s *server) closeGrant(g grant, reason error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	result, e := s.db.Exec("UPDATE requests SET state='released' WHERE subject=? AND id=? AND state='pairing'", g.t.Subject, g.t.ID)
	if e = changed(result, e, "INTENT_EXPIRED"); e != nil {
		return e
	}
	s.rememberLocked(cacheItem{t: g.t, problem: string(publicErr(reason))})
	return nil
}

func (s *server) takeGrant(r *http.Request) (grant, bool) {
	hash := s.digest("invoke", bearer(r))
	s.mu.Lock()
	g, ok := s.pairs[hash]
	delete(s.pairs, hash)
	s.mu.Unlock()
	return g, ok && g.paired && g.until.After(s.clock())
}

func (s *server) revoke(r *http.Request) (any, error) {
	g, ok := s.takeGrant(r)
	if !ok {
		return nil, fault("INTENT_EXPIRED")
	}
	if err := s.closeGrant(g, fault("INTENT_EXPIRED")); err != nil {
		return nil, err
	}
	return map[string]bool{"cancelled": true}, nil
}

func (s *server) invoke(r *http.Request) (any, error) {
	g, ok := s.takeGrant(r)
	if !ok {
		return nil, fault("INTENT_EXPIRED")
	}
	reject := func(e error) (any, error) {
		if err := s.closeGrant(g, e); err != nil {
			return nil, err
		}
		return nil, e
	}
	// 工作空间必须属于百炼北京区官方域名，绝不接受完整地址或其他 Host。
	if w := r.Header.Get("X-Qwen-Workspace"); w != "" {
		m, err := qwen(w)
		if err != nil || g.m.ID != "qwen" {
			return reject(bad)
		}
		g.m = m
	}
	key := r.Header.Get("X-Provider-Key")
	r.Header.Del("X-Provider-Key")
	if len(key) < 12 || len(key) > 512 || strings.ContainsAny(key, " \r\n\t") {
		return reject(bad)
	}
	call := prepare(g.m, g.in, key, nil, evidence{})
	if len(call.Body) > 1<<20 {
		return reject(fault("LIMIT"))
	}
	if e := s.acquire(g.t.Subject, r); e != nil {
		return reject(e)
	}
	defer func() { <-s.slots }()
	if e := s.consume(g.t.Subject, g.t.ID); e != nil {
		return nil, e
	}
	_, e := s.run(r.Context(), g.t, g.in, call)
	return map[string]bool{"complete": true}, e
}
func (s *server) keys() http.Handler {
	origin := s.KeyOrigin
	u, _ := url.Parse(origin)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(keyHTML)
	})
	mux.HandleFunc("GET /key.js", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/javascript")
		w.Write(keyJS)
	})
	mux.HandleFunc("POST /pair", s.wrap(origin, s.pair))
	mux.HandleFunc("POST /invoke", s.wrap(origin, s.invoke))
	mux.HandleFunc("POST /revoke", s.wrap(origin, s.revoke))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		if origin == "" || r.Host != u.Host || r.URL.RawQuery != "" {
			http.NotFound(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
}
