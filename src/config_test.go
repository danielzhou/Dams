package main

import (
	"strings"
	"testing"
)

func TestRuntimeConfig(t *testing.T) {
	for k, v := range map[string]string{
		"STUDIO_ORIGIN": "https://studio.example", "DAMS_SECRET": random(32), "DAMS_DB": "local.sqlite",
		"APP_PORT": "8080", "DAMS_VERIFIED_RATES": "0", "DAMS_EDITS_ENABLED": "0",
		"BYOK_APPROVED": "", "KEY_ORIGIN": "", "DEEPSEEK_API_KEY": random(24),
	} {
		t.Setenv(k, v)
	}
	cfg, e := fromEnv()
	must(t, e)
	check(t, cfg.DisableEdits && cfg.PlatformKey == "")
	t.Setenv("DAMS_VERIFIED_RATES", "1")
	t.Setenv("DAMS_EDITS_ENABLED", "1")
	cfg, e = fromEnv()
	must(t, e)
	check(t, !cfg.DisableEdits && cfg.PlatformKey != "")
	for _, test := range []struct{ key, value string }{
		{"STUDIO_ORIGIN", "bad"}, {"DAMS_SECRET", random(5)}, {"DAMS_DB", " "},
		{"APP_PORT", "65536"}, {"DAMS_VERIFIED_RATES", "true"}, {"DAMS_EDITS_ENABLED", ""},
		{"DEEPSEEK_API_KEY", " "}, {"BYOK_APPROVED", "deepseek"},
	} {
		t.Run(test.key, func(t *testing.T) {
			t.Setenv(test.key, test.value)
			_, err := fromEnv()
			if err == nil || !strings.Contains(err.Error(), test.key) || (test.key == "DAMS_SECRET" && strings.Contains(err.Error(), test.value)) {
				t.Fatal("expected a safe field-specific configuration error")
			}
		})
	}
}
