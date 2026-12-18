package proxy

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"

	"workbench/internal/config"
	"workbench/internal/telemetry"
)

// A work group's code host, GitHub, posts its events to Workbench, the one
// public address, and Workbench passes each to t10-collab unchanged: no
// session and no token, just the hook's signature, which collab checks over
// the exact bytes GitHub signed. See t10-collab's docs/code-host.md.

// codeHookForwarded are the headers a delivery carries that collab reads.
var codeHookForwarded = []string{"Content-Type", "X-GitHub-Event", "X-GitHub-Delivery", "X-Hub-Signature-256"}

// maxCodeDelivery is the largest delivery passed on, GitHub's own cap.
const maxCodeDelivery = 5 << 20

// CodeHook passes a code host delivery for hook to collab's
// /hooks/v1/code/{hook}, with its body and the three GitHub headers as they
// came, and gives back collab's answer. Neither the body nor the signature
// is logged.
func (p *Proxy) CodeHook(w http.ResponseWriter, r *http.Request, hook string) {
	modules := p.moduleList()
	i := slices.IndexFunc(modules, func(m config.Agent) bool { return m.Name == "collab" })
	if i < 0 || hook == "" || strings.ContainsAny(hook, "/.") {
		WriteError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	// Read whole first, so a body too big answers 413 here and not a broken
	// upstream call.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxCodeDelivery))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		WriteError(w, http.StatusRequestEntityTooLarge, "too_large", "a delivery is at most 5 MB")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "invalid_request", "the body couldn't be read")
		return
	}
	headers := http.Header{}
	for _, name := range codeHookForwarded {
		if value := r.Header.Get(name); value != "" {
			headers.Set(name, value)
		}
	}
	headers.Set(clientHeader, "code-host")
	telemetry.Inject(r.Context(), headers)
	target := modules[i].URL.JoinPath("hooks", "v1", "code", hook)
	out := r.Clone(r.Context())
	out.URL = target
	out.URL.Path = "/" + strings.TrimPrefix(target.Path, "/")
	out.URL.RawQuery = ""
	out.Host = target.Host
	out.Header = headers
	out.Body = io.NopCloser(bytes.NewReader(body))
	out.ContentLength = int64(len(body))
	p.rp.ServeHTTP(w, out)
}
