package proxy

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"workbench/internal/config"
)

// A runner's key or token passes through as it came, to automations' runner
// routes and the tool gateway's collab tools, with nothing a browser sends.
func TestRunnerPassesItsKeyThrough(t *testing.T) {
	var got *http.Request
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		w.Header().Set("Mcp-Session-Id", "mcp-1")
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	p := New(nil, []config.Agent{{Name: "automations", URL: mustURL(t, upstream.URL)}}, nil)
	p.Tools = mustURL(t, upstream.URL)

	r := httptest.NewRequest("POST", "/runner/v1/firings/fi_1/heartbeat", strings.NewReader("{}"))
	r.Header.Set("Authorization", "Bearer t10r_key")
	r.Header.Set("Cookie", "wb_session=secret")
	w := httptest.NewRecorder()
	p.Runner(w, r, "firings/fi_1/heartbeat")
	if w.Code != http.StatusOK || got.URL.Path != "/v1/runner/firings/fi_1/heartbeat" || got.Header.Get("Authorization") != "Bearer t10r_key" || got.Header.Get("Cookie") != "" {
		t.Errorf("runner route: %d %q %q %q", w.Code, got.URL.Path, got.Header.Get("Authorization"), got.Header.Get("Cookie"))
	}

	r = httptest.NewRequest("POST", "/runner/mcp", strings.NewReader("{}"))
	r.Header.Set("Authorization", "Bearer firing-token")
	r.Header.Set("Mcp-Session-Id", "mcp-1")
	w = httptest.NewRecorder()
	p.RunnerMCP(w, r)
	if w.Code != http.StatusOK || got.URL.Path != "/mcp/collab" || got.Header.Get("Authorization") != "Bearer firing-token" ||
		got.Header.Get("Mcp-Session-Id") != "mcp-1" || w.Header().Get("Mcp-Session-Id") != "mcp-1" {
		t.Errorf("mcp: %d %q %q", w.Code, got.URL.Path, got.Header.Get("Authorization"))
	}
}

func TestRunnerRefusesWhatIsntARunnerCall(t *testing.T) {
	p := New(nil, []config.Agent{{Name: "automations", URL: mustURL(t, "http://automations:18030")}}, nil)
	for name, c := range map[string]struct {
		path, auth string
		want       int
	}{
		"no key":        {"lease", "", http.StatusUnauthorized},
		"another route": {"admin/automations", "Bearer k", http.StatusNotFound},
		"climbing out":  {"firings/../../admin", "Bearer k", http.StatusNotFound},
	} {
		r := httptest.NewRequest("POST", "/runner/v1/"+c.path, nil)
		if c.auth != "" {
			r.Header.Set("Authorization", c.auth)
		}
		r.Header.Set("Cookie", "wb_session=secret")
		w := httptest.NewRecorder()
		p.Runner(w, r, c.path)
		if w.Code != c.want {
			t.Errorf("%s: %d", name, w.Code)
		}
	}
	w := httptest.NewRecorder()
	p.RunnerMCP(w, httptest.NewRequest("POST", "/runner/mcp", nil))
	if w.Code != http.StatusNotFound {
		t.Errorf("mcp with no tool gateway: %d", w.Code)
	}
}

// A runner's archive calls reach t10-sessions with its sessions token and no
// cookie, and only the three routes a runner needs.
func TestRunnerSessionsPassesItsTokenThrough(t *testing.T) {
	var got *http.Request
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	p := New(nil, []config.Agent{{Name: "sessions", URL: mustURL(t, upstream.URL)}}, nil)
	for _, c := range []struct{ method, path, want string }{
		{"POST", "v1/sessions/coder.runner.4f9c/records", "/v1/sessions/coder.runner.4f9c/records"},
		{"GET", "v1/sessions/coder.runner.4f9c/position", "/v1/sessions/coder.runner.4f9c/position"},
		{"GET", "v1/runner/deletions", "/v1/runner/deletions"},
	} {
		got = nil
		r := httptest.NewRequest(c.method, "/runner/sessions/"+c.path, strings.NewReader("{}"))
		r.Header.Set("Authorization", "Bearer sessions-token")
		r.Header.Set("Cookie", "wb_session=secret")
		w := httptest.NewRecorder()
		p.RunnerSessions(w, r, c.path)
		if w.Code != http.StatusOK || got == nil || got.URL.Path != c.want || got.Method != c.method ||
			got.Header.Get("Authorization") != "Bearer sessions-token" || got.Header.Get("Cookie") != "" {
			t.Errorf("%s %s: %d %v", c.method, c.path, w.Code, got)
		}
	}
	for name, c := range map[string]struct{ method, path, auth string }{
		"reading words":  {"GET", "v1/me/sessions/coder.runner.4f9c/messages", "Bearer t"},
		"wrong method":   {"GET", "v1/sessions/coder.runner.4f9c/records", "Bearer t"},
		"climbing out":   {"GET", "v1/sessions/../position", "Bearer t"},
		"an admin route": {"POST", "v1/admin/deletions", "Bearer t"},
		"no version":     {"GET", "runner/deletions", "Bearer t"},
		"no token":       {"GET", "v1/runner/deletions", ""},
	} {
		got = nil
		r := httptest.NewRequest(c.method, "/runner/sessions/"+c.path, nil)
		if c.auth != "" {
			r.Header.Set("Authorization", c.auth)
		}
		w := httptest.NewRecorder()
		p.RunnerSessions(w, r, c.path)
		if got != nil || (w.Code != http.StatusNotFound && w.Code != http.StatusUnauthorized) {
			t.Errorf("%s: %d, reached %v", name, w.Code, got)
		}
	}
	off := New(nil, nil, nil)
	w := httptest.NewRecorder()
	off.RunnerSessions(w, httptest.NewRequest("GET", "/runner/sessions/v1/runner/deletions", nil), "v1/runner/deletions")
	if w.Code != http.StatusNotFound {
		t.Errorf("with no archive: %d", w.Code)
	}
}

// A runner's file calls reach t10-collab's file routes with its files token as
// it came and no cookie, and nothing else of collab's is reachable.
func TestRunnerFilesPassesItsTokenThrough(t *testing.T) {
	var got *http.Request
	var gotBody int
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		n, _ := io.Copy(io.Discard, r.Body)
		gotBody = int(n)
		w.Header().Set("Content-Disposition", `attachment; filename="report.md"`)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	p := New(nil, []config.Agent{{Name: "collab", URL: mustURL(t, upstream.URL)}}, nil)

	// A download.
	r := httptest.NewRequest("GET", "/runner/files/v1/work-items/wi_1/files/fil_1", nil)
	r.Header.Set("Authorization", "Bearer files-token")
	r.Header.Set("Cookie", "wb_session=secret")
	w := httptest.NewRecorder()
	p.RunnerFiles(w, r, "v1/work-items/wi_1/files/fil_1")
	if w.Code != http.StatusOK || got == nil || got.Method != "GET" || got.URL.Path != "/v1/work-items/wi_1/files/fil_1" ||
		got.Header.Get("Authorization") != "Bearer files-token" || got.Header.Get("Cookie") != "" ||
		w.Header().Get("Content-Disposition") != `attachment; filename="report.md"` {
		t.Errorf("a download: %d %v", w.Code, got)
	}

	for _, c := range []struct{ method, path, want string }{
		{"GET", "v1/work-items/wi_1/files", "/v1/work-items/wi_1/files"},
		{"DELETE", "v1/work-items/wi_1/files/fil_1", "/v1/work-items/wi_1/files/fil_1"},
	} {
		got = nil
		r := httptest.NewRequest(c.method, "/runner/files/"+c.path, nil)
		r.Header.Set("Authorization", "Bearer files-token")
		w := httptest.NewRecorder()
		p.RunnerFiles(w, r, c.path)
		if w.Code != http.StatusOK || got == nil || got.URL.Path != c.want || got.Method != c.method {
			t.Errorf("%s %s: %d %v", c.method, c.path, w.Code, got)
		}
	}

	// A 5 MB upload passes whole, with its name.
	got = nil
	body := strings.Repeat("x", 5<<20)
	r = httptest.NewRequest("POST", "/runner/files/v1/work-items/wi_1/files?name=report.md", strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer files-token")
	r.Header.Set("Content-Type", "application/octet-stream")
	w = httptest.NewRecorder()
	p.RunnerFiles(w, r, "v1/work-items/wi_1/files")
	if w.Code != http.StatusOK || got == nil || got.Method != "POST" || got.URL.Path != "/v1/work-items/wi_1/files" ||
		got.URL.Query().Get("name") != "report.md" || gotBody != len(body) || got.Header.Get("Content-Type") != "application/octet-stream" {
		t.Errorf("a 5 MB upload: %d %v %d", w.Code, got, gotBody)
	}

	for name, c := range map[string]struct{ method, path, auth string }{
		"another collab route": {"GET", "v1/work-items/wi_1/comments", "Bearer t"},
		"the item itself":      {"GET", "v1/work-items/wi_1", "Bearer t"},
		"posting to a file":    {"POST", "v1/work-items/wi_1/files/fil_1", "Bearer t"},
		"putting a file":       {"PUT", "v1/work-items/wi_1/files/fil_1", "Bearer t"},
		"deleting the list":    {"DELETE", "v1/work-items/wi_1/files", "Bearer t"},
		"climbing out":         {"GET", "v1/work-items/../files", "Bearer t"},
		"climbing out a file":  {"GET", "v1/work-items/wi_1/files/..", "Bearer t"},
		"a dot":                {"GET", "v1/work-items/./files", "Bearer t"},
		"an empty item":        {"GET", "v1/work-items//files", "Bearer t"},
		"an empty file":        {"GET", "v1/work-items/wi_1/files/", "Bearer t"},
		"deeper":               {"GET", "v1/work-items/wi_1/files/fil_1/more", "Bearer t"},
		"no version":           {"GET", "work-items/wi_1/files", "Bearer t"},
		"no token":             {"GET", "v1/work-items/wi_1/files", ""},
	} {
		got = nil
		r := httptest.NewRequest(c.method, "/runner/files/", nil)
		if c.auth != "" {
			r.Header.Set("Authorization", c.auth)
		}
		w := httptest.NewRecorder()
		p.RunnerFiles(w, r, c.path)
		if got != nil || (w.Code != http.StatusNotFound && w.Code != http.StatusUnauthorized) {
			t.Errorf("%s: %d, reached %v", name, w.Code, got)
		}
	}
	off := New(nil, nil, nil)
	w = httptest.NewRecorder()
	r = httptest.NewRequest("GET", "/runner/files/v1/work-items/wi_1/files", nil)
	r.Header.Set("Authorization", "Bearer t")
	off.RunnerFiles(w, r, "v1/work-items/wi_1/files")
	if w.Code != http.StatusNotFound {
		t.Errorf("with no collab: %d", w.Code)
	}
}

// A call of MCP 2026-07-28 repeats its method, tool and marked parameters in headers,
// which the tool gateway checks against the body, so they pass as they came.
func TestRunnerMCPKeepsTheCurrentVersionsHeaders(t *testing.T) {
	var got http.Header
	upstream := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = r.Header }))
	defer upstream.Close()
	p := New(nil, nil, nil)
	p.Tools = mustURL(t, upstream.URL)

	r := httptest.NewRequest("POST", "/runner/mcp", strings.NewReader("{}"))
	r.Header.Set("Authorization", "Bearer firing-token")
	want := map[string]string{"MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "=?base64?5p+l6K+i?=", "Mcp-Param-Region": "us-west1"}
	for name, value := range want {
		r.Header.Set(name, value)
	}
	// Twice is for the gateway to refuse, not for this to choose one.
	r.Header.Add("Mcp-Name", "work_get")
	for name, value := range map[string]string{"Cookie": "wb_session=secret", "X-Tenant-ID": "ten_2", "Mcp-Other": "x"} {
		r.Header.Set(name, value)
	}
	p.RunnerMCP(httptest.NewRecorder(), r)
	for name, value := range want {
		if got.Get(name) != value {
			t.Errorf("%s: %q", name, got.Get(name))
		}
	}
	if len(got.Values("Mcp-Name")) != 2 {
		t.Errorf("Mcp-Name: %q", got.Values("Mcp-Name"))
	}
	if got.Get("Cookie")+got.Get("X-Tenant-ID")+got.Get("Mcp-Other") != "" {
		t.Errorf("passed on: %v", got)
	}
}

// A hosted runner's coding agent makes its model calls through /runner/llm
// with its firing's token, sent as x-api-key or as a bearer token; either
// reaches the model gateway as the bearer token, with Anthropic's headers and
// nothing a browser sends.
func TestRunnerLLMPassesTheFiringsTokenToTheModelGateway(t *testing.T) {
	var got *http.Request
	var body string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		b, _ := io.ReadAll(r.Body)
		body = string(b)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: message_stop\ndata: {}\n\n")
	}))
	defer upstream.Close()
	p := New(nil, nil, nil)
	p.LLM = mustURL(t, upstream.URL)

	for name, set := range map[string]func(*http.Request){
		"x-api-key": func(r *http.Request) { r.Header.Set("X-Api-Key", "firing-token") },
		"bearer":    func(r *http.Request) { r.Header.Set("Authorization", "Bearer firing-token") },
	} {
		r := httptest.NewRequest("POST", "/runner/llm/v1/messages", strings.NewReader(`{"model":"claude"}`))
		set(r)
		r.Header.Set("Anthropic-Version", "2023-06-01")
		r.Header.Set("Cookie", "wb_session=secret")
		w := httptest.NewRecorder()
		p.RunnerLLM(w, r, "v1/messages")
		if w.Code != http.StatusOK || got.URL.Path != "/v1/messages" || got.Header.Get("Authorization") != "Bearer firing-token" ||
			got.Header.Get("X-Api-Key") != "" || got.Header.Get("Cookie") != "" || got.Header.Get("Anthropic-Version") != "2023-06-01" ||
			body != `{"model":"claude"}` || !strings.Contains(w.Body.String(), "message_stop") {
			t.Errorf("%s: %d %q %q %q", name, w.Code, got.URL.Path, got.Header.Get("Authorization"), w.Body.String())
		}
	}

	for name, c := range map[string]struct {
		method, path, auth string
		want               int
	}{
		"no token":        {"POST", "v1/messages", "", http.StatusUnauthorized},
		"another route":   {"POST", "v1/chat/completions", "Bearer k", http.StatusNotFound},
		"read":            {"GET", "v1/messages", "Bearer k", http.StatusNotFound},
		"climbing out":    {"POST", "v1/messages/../../admin", "Bearer k", http.StatusNotFound},
		"counting tokens": {"POST", "v1/messages/count_tokens", "Bearer k", http.StatusOK},
	} {
		r := httptest.NewRequest(c.method, "/runner/llm/"+c.path, strings.NewReader("{}"))
		if c.auth != "" {
			r.Header.Set("Authorization", c.auth)
		}
		w := httptest.NewRecorder()
		p.RunnerLLM(w, r, c.path)
		if w.Code != c.want {
			t.Errorf("%s: %d", name, w.Code)
		}
	}
	w := httptest.NewRecorder()
	New(nil, nil, nil).RunnerLLM(w, httptest.NewRequest("POST", "/runner/llm/v1/messages", nil), "v1/messages")
	if w.Code != http.StatusNotFound {
		t.Errorf("no model gateway: %d", w.Code)
	}
}

// A runner reads the environment classes with its key, and nothing else by GET.
func TestRunnerReadsTheClasses(t *testing.T) {
	var got *http.Request
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		_, _ = io.WriteString(w, `{"classes":[]}`)
	}))
	defer upstream.Close()
	p := New(nil, []config.Agent{{Name: "automations", URL: mustURL(t, upstream.URL)}}, nil)
	r := httptest.NewRequest("GET", "/runner/v1/classes", nil)
	r.Header.Set("Authorization", "Bearer t10r_key")
	w := httptest.NewRecorder()
	p.Runner(w, r, "classes")
	if w.Code != http.StatusOK || got.Method != "GET" || got.URL.Path != "/v1/runner/classes" || got.Header.Get("Authorization") != "Bearer t10r_key" {
		t.Errorf("classes: %d %v", w.Code, got)
	}
	for _, c := range []struct{ method, path string }{{"GET", "lease"}, {"GET", "firings/fi_1"}, {"POST", "classes"}} {
		r := httptest.NewRequest(c.method, "/runner/v1/"+c.path, nil)
		r.Header.Set("Authorization", "Bearer t10r_key")
		w := httptest.NewRecorder()
		p.Runner(w, r, c.path)
		if w.Code != http.StatusNotFound {
			t.Errorf("%s %s: %d", c.method, c.path, w.Code)
		}
	}
}
