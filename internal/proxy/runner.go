package proxy

import (
	"net/http"
	"net/url"
	"slices"
	"strings"

	"workbench/internal/config"
	"workbench/internal/telemetry"
)

// External agent teammates' runners work outside t10 and call in, so they reach
// t10 here, at the one address people use, rather than at services that are
// only inside the cluster. A runner has no session: its runner key, or a
// firing's token, passes through unchanged, and the service behind checks it.
// See t10-agent-control's docs/external-teammates.md.

// runnerRoutes are the first parts of t10-automations' runner routes, by
// method: a runner posts its leases and firings, and reads the deployment's
// environment classes, whose checks it runs to say which it can take.
var runnerRoutes = map[string][]string{
	http.MethodPost: {"lease", "firings", "disconnect"},
	http.MethodGet:  {"classes"},
}

// runnerForwarded is what a runner may pass on: an MCP client's headers too.
var runnerForwarded = []string{"Accept", "Content-Type", "Last-Event-Id", "Mcp-Session-Id", "Mcp-Protocol-Version", "Mcp-Method", "Mcp-Name"}

// runnerParams start the headers in which an MCP client of 2026-07-28 repeats
// parameters a tool marks.
const runnerParams = "Mcp-Param-"

// Runner passes a runner's call to t10-automations, mapping /runner/v1/x to
// /v1/runner/x.
func (p *Proxy) Runner(w http.ResponseWriter, r *http.Request, path string) {
	first, _, _ := strings.Cut(path, "/")
	modules := p.moduleList()
	i := slices.IndexFunc(modules, func(m config.Agent) bool { return m.Name == "automations" })
	if i < 0 || !slices.Contains(runnerRoutes[r.Method], first) || slices.Contains(strings.Split(path, "/"), "..") {
		WriteError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	p.forwardRunner(w, r, modules[i].URL.JoinPath("v1", "runner", path))
}

// RunnerMCP passes a runner's MCP call, with its firing's token, to the tool
// gateway's collab tools.
func (p *Proxy) RunnerMCP(w http.ResponseWriter, r *http.Request) {
	if p.Tools == nil {
		WriteError(w, http.StatusNotFound, "not_found", "external teammates' tools aren't set up here")
		return
	}
	p.forwardRunner(w, r, p.Tools.JoinPath("mcp", "collab"))
}

// runnerLLM are the model gateway's Anthropic Messages routes a hosted
// runner's coding agent calls, under /runner/llm/.
var runnerLLM = []string{"v1/messages", "v1/messages/count_tokens"}

// llmForwarded is what a coding agent's model calls may pass on: Anthropic's
// own headers, besides the body's type.
var llmForwarded = []string{"Accept", "Content-Type", "Anthropic-Version", "Anthropic-Beta"}

// RunnerLLM passes a hosted runner's model call, with its firing's tool
// token, to the model gateway's Anthropic Messages endpoint, mapping
// /runner/llm/v1/messages to /v1/messages. Claude Code sends the token an
// apiKeyHelper prints as x-api-key or as a bearer token; either goes on as
// the bearer token, so the tenant's model keys are used and the call is
// counted under the teammate.
func (p *Proxy) RunnerLLM(w http.ResponseWriter, r *http.Request, path string) {
	if p.LLM == nil {
		WriteError(w, http.StatusNotFound, "not_found", "hosted runners' model calls aren't set up here")
		return
	}
	if r.Method != http.MethodPost || !slices.Contains(runnerLLM, path) {
		WriteError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || strings.TrimSpace(token) == "" {
		token = r.Header.Get("X-Api-Key")
	}
	if strings.TrimSpace(token) == "" {
		w.Header().Set("WWW-Authenticate", "Bearer")
		WriteError(w, http.StatusUnauthorized, "unauthorized", "a firing's token is required")
		return
	}
	headers := http.Header{}
	for name, values := range r.Header {
		if slices.Contains(llmForwarded, name) {
			headers[name] = values
		}
	}
	headers.Set(clientHeader, "t10-runner")
	telemetry.Inject(r.Context(), headers)
	p.forward(w, r, p.LLM.JoinPath(path), headers, token)
}

// runnerRoute is one route behind the runner door, by method and path parts, where
// "*" is one segment, such as a session or item ID.
type runnerRoute struct {
	method string
	parts  []string
}

// runnerSessions are the t10-sessions routes a runner's sessions token may
// call, by method: shipping a session it runs, reading how far it's stored,
// and reading which of its account's sessions were deleted. No route that
// reads words is here.
var runnerSessions = []runnerRoute{
	{http.MethodPost, []string{"sessions", "*", "records"}},
	{http.MethodGet, []string{"sessions", "*", "position"}},
	{http.MethodGet, []string{"runner", "deletions"}},
}

// RunnerSessions passes a runner's archive call, with its firing's sessions
// token, to t10-sessions, the sessions module, mapping /runner/sessions/v1/x
// to /v1/x.
func (p *Proxy) RunnerSessions(w http.ResponseWriter, r *http.Request, path string) {
	modules := p.moduleList()
	i := slices.IndexFunc(modules, func(m config.Agent) bool { return m.Name == "sessions" })
	if i < 0 {
		WriteError(w, http.StatusNotFound, "not_found", "the session archive isn't set up here")
		return
	}
	archive := modules[i].URL
	parts, allowed := allowedRoute(runnerSessions, r.Method, path)
	if !allowed {
		WriteError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	p.forwardRunner(w, r, archive.JoinPath(append([]string{"v1"}, parts...)...))
}

// runnerFiles are the t10-collab routes a runner's files token may call, by
// method: listing and adding a work item's files, and reading and removing one.
var runnerFiles = []runnerRoute{
	{http.MethodGet, []string{"work-items", "*", "files"}},
	{http.MethodPost, []string{"work-items", "*", "files"}},
	{http.MethodGet, []string{"work-items", "*", "files", "*"}},
	{http.MethodDelete, []string{"work-items", "*", "files", "*"}},
}

// RunnerFiles passes a runner's call about a work item's files, with its
// firing's files token, to t10-collab, the collab module, mapping
// /runner/files/v1/x to /v1/x. Bodies pass up to maxBody, above collab's 5 MB.
func (p *Proxy) RunnerFiles(w http.ResponseWriter, r *http.Request, path string) {
	modules := p.moduleList()
	i := slices.IndexFunc(modules, func(m config.Agent) bool { return m.Name == "collab" })
	if i < 0 {
		WriteError(w, http.StatusNotFound, "not_found", "work items aren't set up here")
		return
	}
	parts, ok := allowedRoute(runnerFiles, r.Method, path)
	if !ok {
		WriteError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	p.forwardRunner(w, r, modules[i].URL.JoinPath(append([]string{"v1"}, parts...)...))
}

// allowedRoute says whether a path under v1/ is one of routes for this method,
// and gives its parts. Empty, "." and ".." parts never match.
func allowedRoute(routes []runnerRoute, method, path string) ([]string, bool) {
	rest, ok := strings.CutPrefix(path, "v1/")
	if !ok {
		return nil, false
	}
	parts := strings.Split(rest, "/")
	return parts, slices.ContainsFunc(routes, func(route runnerRoute) bool {
		if route.method != method || len(route.parts) != len(parts) {
			return false
		}
		for i, part := range route.parts {
			if parts[i] == "" || parts[i] == "." || parts[i] == ".." || (part != "*" && part != parts[i]) {
				return false
			}
		}
		return true
	})
}

func (p *Proxy) forwardRunner(w http.ResponseWriter, r *http.Request, target *url.URL) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || strings.TrimSpace(token) == "" {
		w.Header().Set("WWW-Authenticate", "Bearer")
		WriteError(w, http.StatusUnauthorized, "unauthorized", "a runner key or a firing's token is required")
		return
	}
	headers := http.Header{}
	for name, values := range r.Header {
		if slices.Contains(runnerForwarded, name) || strings.HasPrefix(name, runnerParams) {
			headers[name] = values
		}
	}
	headers.Set(clientHeader, "t10-runner")
	telemetry.Inject(r.Context(), headers)
	p.forward(w, r, target, headers, token)
}
