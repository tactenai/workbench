---
title: "workbench API"
audience: contributor
kind: reference
status: current
summary: "Routes of workbench's server, the backend for its own web app. Other clients call the services directly."
---

# workbench API

The reference for the routes `workbench`'s server answers. It's a backend for its own web app: the browser holds a session cookie and never a token, and the server adds the signed-in person's token as it forwards to agents, modules and `auth-server`. Any other client should call those services directly. [`design.md`](design.md) explains the app, and [`module-visibility.md`](module-visibility.md) how modules join it.

## Reaching it

The app's own origin, `http://127.0.0.1:8083` in Compose. Use `127.0.0.1`, not `localhost`, because the sign-in redirect in `auth-server`'s `clients.yaml` matches exactly.

## Conventions

- **The session** is a cookie set by `/auth/callback`. Every `/api/` route needs it, and answers `401 signed_out` without a live one.
- **Same origin.** Every write must carry `Origin` equal to the app's public URL, or it answers `403 origin_not_allowed`.
- **Errors** from this server look like `{"error": "<code>", "message": "<words>"}`. A forwarded request answers whatever the service behind it answered.
- **Bodies** to an agent are at most 16 MiB.

## Sign-in

| Method and path | Does |
| --- | --- |
| `GET /auth/login?next=&reason=&lang=&stepup=` | Start signing in at `auth-server`. A `next` under `/t/<tenant>/` names the tenant. `stepup=1` signs in again with a fresh second factor, replacing this browser's session, for a change `auth-server` only takes with one, such as a partner's |
| `GET /auth/callback` | Where `auth-server` sends the browser back. Sets the session and goes to `next` (through `/auth/start` when `next` is the bare root), or to `/signed-out?reason=` (`mfa`, `no_access`, `failed`) |
| `GET /auth/start` | After a sign-in to the bare root: the start place in the signed-in tenant (`start` in `auth-server`'s `/v1/me/homes`) when it is another app, else `/` |
| `POST /auth/logout` | End this session, answering `{redirect}`: the address that ends the person's other web sessions |
| `GET /auth/session` | `204` while the session lives. Open tabs poll it to notice a sign-out elsewhere |
| `POST /auth/tenant` | Switch the session's tenant: `{tenant}`, answering `204` |
| `GET /auth/leave`, `GET /auth/account` | Redirects to `auth-server`'s sign-out and account pages |
| `GET /signed-out` | Where a finished sign-out lands |

## The app's own routes

| Method and path | Does |
| --- | --- |
| `GET /api/config` | What to show: `agents`, `profiles`, `modules` (each manifest with `id`, `api_version`, `features`, `enabled`, and `app`, `attention` and `events` when it has them), `unavailable_modules`, `voice`, `account_url`, `console_url` for a platform admin, and `access` (`modules`, `module_admin`) when known |
| `GET /api/me` | `user_id`, `display_name`, `active_tenant`, `tenants` and `sign_in_name` |
| `GET`, `PUT /api/auto-apply` | `{modules}`: the modules, by action prefix, where the person lets their assistant act without asking, from and to `auth-server`'s `/v1/me/auto-apply`. `PUT` takes the whole list and needs a same-origin request. Settings shows a switch for each module whose manifest lists `auto_apply` |
| `GET /api/preferences` | The person's `language` and `theme`, and the `languages` the deployment offers, from `auth-server`. They're chosen on the account page, so Workbench doesn't save them |
| `POST /api/voice/admission` | Join a call: `{room, client?}`, answering `auth-server`'s room admission |

`access` and `console_url` decide only what to show. Each module and the console check again themselves.

## Forwarding

| Path | Goes to |
| --- | --- |
| `GET /api/agents/{agent}/voice?session=…&lang=…` | A voice message's WebSocket, relayed to `ai-gateway-agent`'s `/agent/voice` with the person's token and the session as `Agent-Session-Id`. The origin must be this site's. Frames are in ai-gateway's [`docs/voice-messages.md`](../../ai-gateway/docs/voice-messages.md). Offered unless `VOICE_MESSAGES=false` (`voice_messages` in `/api/config`) |
| `GET`, `POST`, `DELETE /api/agents/{agent}/agent` | The agent route, `ai-gateway-agent` where it runs, or the agent's own `/agent`. The `/agent` contract in [`contracts/agent/`](../../contracts/agent/README.md) passes through, with `Agent-Session-Id`, `Agent-Method` and `Last-Event-ID`. A new session gets `Agent-Name`. Token usage in `session.get` is removed for anyone but a tenant admin |
| `/api/modules/{module}/{path…}` | The module named in `MODULE_URLS` or `MODULES_DIR`, at `/{path…}`. So `/api/modules/collab/v1/work-items` is `t10-collab`'s `/v1/work-items`. An unknown module answers `404 unknown_module`. With `sandbox` in `MODULE_URLS`, `/api/modules/sandbox/me/workspaces/{session}/files` and `/file?path=` are t10-sandbox's owner routes for the person's own conversation's workspace, a file coming as a download with t10-sandbox's headers kept |
| `/api/org/{tenant}/{path…}` | `auth-server`'s `/v1/tenants/{tenant}/{path…}`, for `members`, `placements`, `invitations`, `units`, `grants`, `audit`, `roles`, `permission-catalog`, `agent-accounts` and `partners`; and `partner-adapters`, which is `auth-server`'s `/v1/partner-adapters`. `auth-server` checks that the caller administers that tenant |
| `POST /runner/v1/{path…}`, `GET /runner/v1/classes` | `t10-automations`' runner routes, `/v1/runner/{path…}`, for external teammates' runners: `POST` for `lease`, `firings/…` and `disconnect`, `GET` only for `classes`, the environment classes with their checks. No session or origin check: the runner key or firing token passes through, and `t10-automations` checks it |
| `POST /runner/llm/v1/messages`, `POST /runner/llm/v1/messages/count_tokens` | `ai-gateway-llm`'s Anthropic Messages endpoint, when `LLM_URL` is set, for a hosted runner's coding agent using `/runner/llm` as its Anthropic base URL. The firing's token comes as `Authorization: Bearer` or `x-api-key` and goes on as `Authorization: Bearer`; only `Content-Type`, `Accept`, `Anthropic-Version` and `Anthropic-Beta` pass besides. The answer, streamed or not, comes back as it is. Without a token `401`; any other path or method, or no `LLM_URL`, `404` |
| `/runner/mcp` | The tool gateway's collab tools, when `TOOLS_URL` is set, for a runner holding a firing's token. MCP's own headers pass, `Mcp-Method`, `Mcp-Name` and `Mcp-Param-*` among them |
| `/runner/sessions/v1/...` | `t10-sessions`, when `sessions` is in `MODULE_URLS`, for a runner holding its firing's `sessions_token`: only `POST sessions/{session}/records`, `GET sessions/{session}/position` and `GET runner/deletions`. No route that reads words. Anything else is `404` |
| `/runner/files/v1/...` | `t10-collab`, when `collab` is in `MODULE_URLS`, for a runner holding its firing's `files_token`: only `GET` and `POST work-items/{id}/files` and `GET` and `DELETE work-items/{id}/files/{file}`, with bodies up to 16 MB (collab refuses a file over 5 MB). Anything else, or a path with an empty, `.` or `..` part, is `404` |
| `POST /hooks/v1/code/{hook}` | `t10-collab`'s code host delivery route, when `collab` is in `MODULE_URLS`, for a work group's GitHub hook. No session, token or origin check: the body and `X-GitHub-Event`, `X-GitHub-Delivery` and `X-Hub-Signature-256` pass through unchanged, and collab checks the signature. Over 5 MB is `413`; without collab, or with a hook ID holding `/` or `.`, `404` |
| `POST /hooks/v1/signals/{hook}` | `t10-collab`'s webhook delivery route, when `collab` is in `MODULE_URLS`, for a work group's webhook (t10-collab's `docs/signals.md`). No session, token or origin check: the body and `Content-Type`, `X-Hub-Signature-256`, `Authorization`, `Idempotency-Key`, `X-GitHub-Delivery` and `X-Request-Id` pass through unchanged, and collab checks the sender's proof, a signature over the body or the secret as a bearer token. Over 64 KB is `413`; without collab, or with a hook ID holding `/` or `.`, `404` |

Each forward carries the trace headers, `X-Turn-ID` and `X-Session-ID`. A typed turn starts its trace here when the browser sends none.

Every other path under `/api/` answers `404 not_found`, and any other path serves the web app.

## Health

`GET /healthz` answers `{"ok": true}`, and `GET /readyz` `{"ready": true}` while Postgres answers, else `503`.

## Error codes

| Status | `error` | Means |
| --- | --- | --- |
| 400 | `invalid_request` | A malformed body |
| 401 | `signed_out` | No live session: sign in again |
| 401 | `unauthorized` | A runner route without a bearer token |
| 403 | `origin_not_allowed` | A write from another site |
| 403 | `tenant_denied`, `mfa_required` | Not a member of that tenant, or it requires a second factor |
| 404 | `not_found`, `unknown_agent`, `unknown_module` | No such route, agent or module |
| 413 | `too_large` | A request to an agent over 16 MiB |
| 502 | `account_unavailable` | `auth-server`'s answer couldn't be read |
| 503 | `auth_unavailable` | The session can't be checked right now |

## Docs for coding agents

`POST /docs/mcp` serves this repo's docs for people building on t10, over MCP and with no token, as the workspace's [docs contract](../../contracts/docs/README.md) describes. `workbench docs <addr>` serves only that route, for the contract's suite.
