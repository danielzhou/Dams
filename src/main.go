package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func validOrigin(raw string) bool {
	u, e := url.Parse(raw)
	return e == nil && u.Host != "" && u.User == nil && raw == u.Scheme+"://"+u.Host &&
		(u.Scheme == "https" || u.Scheme == "http" && u.Hostname() == "127.0.0.1")
}
func readLimits() (quotaLimits, error) {
	limits := defaultLimits()
	for _, field := range []struct {
		name   string
		target *int
		max    int
	}{
		{"DAMS_PROJECT_LIMIT", &limits.Projects, 100},
		{"DAMS_DAILY_ROUNDS", &limits.Rounds, 10000},
	} {
		if raw, ok := os.LookupEnv(field.name); ok {
			n, err := strconv.Atoi(raw)
			if err != nil || n < 1 || n > field.max {
				return limits, errors.New(field.name + " must be 1.." + strconv.Itoa(field.max))
			}
			*field.target = n
		}
	}
	return limits, nil
}
func fromEnv() (config, error) {
	cfg := config{Origin: os.Getenv("STUDIO_ORIGIN"), Secret: os.Getenv("DAMS_SECRET"), Release: os.Getenv("RELEASE"), KeyOrigin: os.Getenv("KEY_ORIGIN")}
	if !validOrigin(cfg.Origin) {
		return cfg, errors.New("STUDIO_ORIGIN must be a valid origin")
	}
	if len(strings.TrimSpace(cfg.Secret)) < 32 {
		return cfg, errors.New("DAMS_SECRET must contain at least 32 bytes")
	}
	if strings.TrimSpace(os.Getenv("DAMS_DB")) == "" {
		return cfg, errors.New("DAMS_DB is required")
	}
	if port := os.Getenv("APP_PORT"); port != "" {
		if n, err := strconv.ParseUint(port, 10, 16); err != nil || n == 0 {
			return cfg, errors.New("APP_PORT must be 1..65535")
		}
	}
	for _, name := range []string{"DAMS_EDITS_ENABLED", "DAMS_VERIFIED_RATES"} {
		if value := os.Getenv(name); value != "0" && value != "1" {
			return cfg, errors.New(name + " must be 0 or 1")
		}
	}
	cfg.DisableEdits = os.Getenv("DAMS_EDITS_ENABLED") == "0"
	if os.Getenv("DAMS_VERIFIED_RATES") == "1" {
		cfg.PlatformKey = strings.TrimSpace(os.Getenv("DEEPSEEK_API_KEY"))
		if cfg.PlatformKey == "" {
			return cfg, errors.New("DEEPSEEK_API_KEY required when DAMS_VERIFIED_RATES=1")
		}
	}
	if cfg.KeyOrigin == "" && os.Getenv("BYOK_APPROVED") != "" {
		return cfg, errors.New("KEY_ORIGIN required for BYOK_APPROVED")
	}
	var err error
	cfg.Limits, err = readLimits()
	if err != nil {
		return cfg, err
	}
	return withProviders(cfg)
}

func withProviders(cfg config) (config, error) {
	if cfg.KeyOrigin != "" {
		if !validOrigin(cfg.KeyOrigin) || cfg.Origin == cfg.KeyOrigin {
			return cfg, errors.New("independent KEY_ORIGIN required")
		}
		for _, p := range strings.Split(os.Getenv("BYOK_APPROVED"), ",") {
			switch p {
			case "deepseek":
				cfg.Models = append(cfg.Models, deepseek())
			case "qwen":
				m, e := qwen(os.Getenv("QWEN_WORKSPACE"))
				if e != nil {
					return cfg, errors.New("invalid QWEN_WORKSPACE")
				}
				cfg.Models = append(cfg.Models, m)
			case "":
			default:
				return cfg, errors.New("unsupported BYOK_APPROVED provider")
			}
		}
	}
	return cfg, nil
}
func listen(addr string, h http.Handler) *http.Server {
	return &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 105 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
}
func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	syscall.Umask(0077)
	if err := runService(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}

func runService() error {
	cfg, e := fromEnv()
	if e != nil {
		slog.Error("invalid_configuration", "reason", e.Error())
		return errors.New("startup_failed")
	}
	path := os.Getenv("DAMS_DB")
	dir, err := os.Stat(filepath.Dir(path))
	if err != nil || !dir.IsDir() {
		return errors.New("ledger_directory_unavailable")
	}
	if len(os.Args) == 2 && os.Args[1] == "--check-config" {
		return nil
	}
	// The kernel releases the lock on exit. Never unlink it while contenders may exist.
	lock, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return errors.New("ledger_lock_failed")
	}
	defer lock.Close()
	if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return errors.New("ledger_lock_failed")
	}
	port := os.Getenv("APP_PORT")
	if port == "" {
		port = "8080"
	}
	ports := []string{port}
	local := cfg.Origin == "http://127.0.0.1:4173"
	if local {
		ports = append(ports, "4173")
	}
	if len(cfg.Models) > 0 {
		ports = append(ports, "8081")
	}
	// Only a process owning every socket may recover in-flight requests.
	listeners := make([]net.Listener, 0, len(ports))
	for _, p := range ports {
		ln, err := net.Listen("tcp", "127.0.0.1:"+p)
		if err != nil {
			return errors.New("listen_failed")
		}
		defer ln.Close()
		listeners = append(listeners, ln)
	}
	l, e := openLedger(path, time.Now)
	if e != nil {
		return errors.New("ledger_unavailable")
	}
	defer l.db.Close()
	if l.sanity() != nil {
		return errors.New("ledger_unavailable")
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.Proxy = nil
	s := newServer(cfg, l, upstream{&http.Client{Transport: tr, Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}})
	handlers := []http.Handler{s.api()}
	if local {
		handlers = append(handlers, http.FileServer(http.Dir("web/dist")))
	}
	if len(cfg.Models) > 0 {
		handlers = append(handlers, s.keys())
	}
	return s.serve(listeners, handlers)
}

func (s *server) serve(listeners []net.Listener, handlers []http.Handler) error {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	failed := make(chan error, len(listeners))
	servers := make([]*http.Server, len(listeners))
	for i, ln := range listeners {
		srv := listen(ln.Addr().String(), handlers[i])
		servers[i] = srv
		go func() {
			if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
				failed <- errors.New("listen_failed")
				cancel()
			}
		}()
	}
	slog.Info("start", "release", s.Release, "platform", s.PlatformKey != "", "models", len(s.Models))
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			s.sweep()
			if s.clean() != nil {
				slog.Error("ledger_cleanup")
			}
		case <-ctx.Done():
			stop, end := context.WithTimeout(context.Background(), 100*time.Second)
			defer end()
			for _, srv := range servers {
				if srv.Shutdown(stop) != nil {
					slog.Warn("drain_timeout")
				}
			}
			select {
			case err := <-failed:
				return err
			default:
				return nil
			}
		}
	}
}
