package proxy

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"workbench/internal/config"
)

// A delivery passes through: collab gets the same body and the three GitHub
// headers, with nothing a browser sends, and the caller gets collab's status.
func TestADeliveryPassesThrough(t *testing.T) {
	var got *http.Request
	var gotBody []byte
	collab := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusAccepted)
	}))
	defer collab.Close()
	p := New(nil, []config.Agent{{Name: "collab", URL: mustURL(t, collab.URL)}}, nil)

	body := []byte(`{"action":"closed","number":42}` + "\n")
	r := httptest.NewRequest("POST", "/hooks/v1/code/hk_1?x=1", bytes.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-GitHub-Event", "pull_request")
	r.Header.Set("X-GitHub-Delivery", "d-1")
	r.Header.Set("X-Hub-Signature-256", "sha256=abc")
	r.Header.Set("Cookie", "wb_session=secret")
	r.Header.Set("Authorization", "Bearer someone")
	w := httptest.NewRecorder()
	p.CodeHook(w, r, "hk_1")
	if w.Code != http.StatusAccepted {
		t.Fatalf("status = %d", w.Code)
	}
	if got.URL.Path != "/hooks/v1/code/hk_1" || got.URL.RawQuery != "" || !bytes.Equal(gotBody, body) {
		t.Errorf("collab got %s?%s %q", got.URL.Path, got.URL.RawQuery, gotBody)
	}
	for name, want := range map[string]string{
		"X-GitHub-Event": "pull_request", "X-GitHub-Delivery": "d-1", "X-Hub-Signature-256": "sha256=abc",
		"Cookie": "", "Authorization": "",
	} {
		if got.Header.Get(name) != want {
			t.Errorf("%s = %q, want %q", name, got.Header.Get(name), want)
		}
	}
}

func TestADeliveryTooBigOrNowhere(t *testing.T) {
	called := false
	collab := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { called = true }))
	defer collab.Close()
	p := New(nil, []config.Agent{{Name: "collab", URL: mustURL(t, collab.URL)}}, nil)
	w := httptest.NewRecorder()
	p.CodeHook(w, httptest.NewRequest("POST", "/hooks/v1/code/hk_1", strings.NewReader(strings.Repeat(" ", 5<<20+1))), "hk_1")
	if w.Code != http.StatusRequestEntityTooLarge || called {
		t.Errorf("over 5 MB: %d, collab called %v", w.Code, called)
	}
	w = httptest.NewRecorder()
	p.CodeHook(w, httptest.NewRequest("POST", "/hooks/v1/code/a/../b", nil), "a/../b")
	if w.Code != http.StatusNotFound || called {
		t.Errorf("a path that climbs: %d", w.Code)
	}
	w = httptest.NewRecorder()
	New(nil, nil, nil).CodeHook(w, httptest.NewRequest("POST", "/hooks/v1/code/hk_1", nil), "hk_1")
	if w.Code != http.StatusNotFound {
		t.Errorf("without collab: %d", w.Code)
	}
}

// A webhook's delivery passes through with what proves its sender, the
// signature or the secret as a bearer token, and nothing a browser sends.
func TestAWebhookDeliveryPassesThrough(t *testing.T) {
	var got *http.Request
	var gotBody []byte
	collab := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusAccepted)
	}))
	defer collab.Close()
	p := New(nil, []config.Agent{{Name: "collab", URL: mustURL(t, collab.URL)}}, nil)

	body := []byte(`{"issue":{"id":4411}}`)
	r := httptest.NewRequest("POST", "/hooks/v1/signals/sh_1?secret=nope", bytes.NewReader(body))
	for name, value := range map[string]string{
		"Content-Type": "application/json", "Authorization": "Bearer the-webhooks-secret", "X-Hub-Signature-256": "sha256=abc",
		"Idempotency-Key": "d-1", "X-Request-Id": "r-1", "Cookie": "wb_session=secret", "X-GitHub-Event": "push",
	} {
		r.Header.Set(name, value)
	}
	w := httptest.NewRecorder()
	p.SignalHook(w, r, "sh_1")
	if w.Code != http.StatusAccepted {
		t.Fatalf("status = %d", w.Code)
	}
	if got.URL.Path != "/hooks/v1/signals/sh_1" || got.URL.RawQuery != "" || !bytes.Equal(gotBody, body) {
		t.Errorf("collab got %s?%s %q", got.URL.Path, got.URL.RawQuery, gotBody)
	}
	for name, want := range map[string]string{
		"Authorization": "Bearer the-webhooks-secret", "X-Hub-Signature-256": "sha256=abc", "Idempotency-Key": "d-1", "X-Request-Id": "r-1",
		"Cookie": "", "X-GitHub-Event": "",
	} {
		if got.Header.Get(name) != want {
			t.Errorf("%s = %q, want %q", name, got.Header.Get(name), want)
		}
	}

	called := false
	collab.Config.Handler = http.HandlerFunc(func(http.ResponseWriter, *http.Request) { called = true })
	w = httptest.NewRecorder()
	p.SignalHook(w, httptest.NewRequest("POST", "/hooks/v1/signals/sh_1", strings.NewReader(strings.Repeat(" ", 64<<10+1))), "sh_1")
	if w.Code != http.StatusRequestEntityTooLarge || called {
		t.Errorf("over 64 KB: %d, collab called %v", w.Code, called)
	}
	w = httptest.NewRecorder()
	p.SignalHook(w, httptest.NewRequest("POST", "/hooks/v1/signals/a/../b", nil), "a/../b")
	if w.Code != http.StatusNotFound || called {
		t.Errorf("a path that climbs: %d", w.Code)
	}
}
