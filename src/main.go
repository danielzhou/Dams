package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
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
	cfg, e := fromEnv()
	if e != nil {
		slog.Error("invalid_configuration", "reason", e.Error())
		os.Exit(1)
	}
	if len(os.Args) == 2 && os.Args[1] == "--check-config" {
		return
	}
	l, e := openLedger(os.Getenv("DAMS_DB"), time.Now)
	if e != nil || l.sanity() != nil {
		slog.Error("ledger_unavailable")
		os.Exit(1)
	}
	defer l.db.Close()
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.Proxy = nil
	s := newServer(cfg, l, upstream{&http.Client{Transport: tr, Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}})
	port := os.Getenv("APP_PORT")
	if port == "" {
		port = "8080"
	}
	servers := []*http.Server{listen("127.0.0.1:"+port, s.api())}
	if cfg.Origin == "http://127.0.0.1:4173" {
		servers = append(servers, listen("127.0.0.1:4173", http.FileServer(http.Dir("web/dist"))))
	}
	if len(cfg.Models) > 0 {
		servers = append(servers, listen("127.0.0.1:8081", s.keys()))
	}
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	for _, srv := range servers {
		go func() {
			if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				slog.Error("listen_failed")
				cancel()
			}
		}()
	}
	slog.Info("start", "release", cfg.Release, "platform", cfg.PlatformKey != "", "models", len(cfg.Models))
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			s.sweep()
			if l.clean() != nil {
				slog.Error("ledger_cleanup")
			}
		case <-ctx.Done():
			stop, end := context.WithTimeout(context.Background(), 100*time.Second)
			for _, srv := range servers {
				if srv.Shutdown(stop) != nil {
					slog.Warn("drain_timeout")
				}
			}
			end()
			return
		}
	}
}
