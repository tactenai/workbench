# Workbench

> **Part of [t10](https://github.com/tactenai/t10)**, the self-hosted platform for AI agents that act for a whole team, each with the permissions of the person who asked. Start there to run everything in about five minutes, and star it if it helps.

The web client and application server for the t10 multi-tenant AI agent platform: conversations, real-time voice calls, task collaboration, and tenant administration.

## Project Description

**Workbench** is the flagship web client where users and teams interact with their t10 AI agents. Served by a lightweight Go backend daemon and built as a modern React SPA, Workbench integrates conversational chat, real-time WebRTC audio calls, business modules (such as task management and knowledge bases), and comprehensive tenant administration into a single workspace.

### Key Capabilities

- **Conversational Agent Workspace**: Multi-session streaming chat with AI agents via Streamable HTTP (JSON-RPC/SSE) through `ai-gateway` or directly to agent harnesses (such as `agent-pi` and `agent-ti`). Features conversation persistence, markdown formatting, and structured tool result extraction.
- **Real-Time Voice Calls**: Integrated WebRTC voice calling powered by LiveKit and `t10-livekit-agent`, featuring full-duplex audio, voice activity detection, and speech-to-text transcript streaming directly inside the conversation view.
- **Teammate Task Collaboration**: Seamless integration with the `t10-collab` module for creating, delegating, commenting on, and managing shared work items and backlogs among team members and AI agents.
- **Knowledge Base & Document Sets**: Document management powered by `t10-knowledge`, enabling file uploads, text extraction, version rollback, and search across bases and document sets.
- **Tenant Administration**: Self-service management for tenant admins covering organizational trees, members, invitations, MFA policies, agent fleet enablement (via `t10-agent-control`), and audit activities.
- **Security-First Session Architecture**: Zero token exposure in the browser. The frontend communicates exclusively via secure, HTTP-only session cookies with the Go backend, which manages token lifecycle, row-locked refresh flows, and downstream delegated authorization with `auth-server`.

## Status

| Milestone | State |
| --- | --- |
| M1 Core conversations | Built and tested against a real auth service and `agent-pi` with a scripted model. Needs the uncommitted `agent-pi` and `auth-server` changes listed below |
| M2 Working results | Built, except tool argument and result summaries, which need `agent-pi` changes. Activity lines show tool names only |
| M3 Voice | Live calls work inside a conversation, tested with a browser's fake microphone, real speech services and a scripted model. Spoken turns land in the transcript. A real model's spoken style and a person on a microphone are untested. Voice messages aren't built |
| M4 People's work | Tasks, offers, sending, comments, shared lists, claiming, notifications and the manager visibility setting are built on `t10-collab` as it stands. The departure queue and daily digest aren't built, because `t10-collab` has neither |
| M5 Desktop and projects | Not started. Not committed |

### Changes in sibling repos

Both are in the working trees, uncommitted, alongside other work there.

| Repo | Change |
| --- | --- |
| `agent-pi` | `session.messages`, `session.update`, archiving, `session.list` paging with `lastActiveAt` and `busy`, a limit of 200 open sessions and a 16 MB body in `assistant`, and the `<work_item>` rule in its prompt |
| `auth-server` | The `t10-workbench` client in `clients.yaml`. A running server needs a restart to read it |

### Waiting on other repos

| Gap | Effect here | Repo |
| --- | --- | --- |
| `/v1/people` has no `relation` | The send form can't say which of offer or assignment will happen, so it states both. The result shown is the service's | `t10-collab` |
| A redeemed code can't name the tenant for someone in several, and the list needs a token | They type a tenant ID once. `sample-multi` shows it | `auth-server` |
| `/v1/signout` takes same-origin posts only | Sign-out ends the workbench session. The signed-out page says the hosted session stays, and links to where it can end. Until then, Sign in won't ask for a password | `auth-server` |
| Tool payload inspection | Activity details require `agent-pi` with the `session.tool` method; older agents show a recoverable error | `agent-pi` |
| `session.messages` leaves out image data | A reloaded conversation shows how many images a message had, not the images | `agent-pi` |

## Run it

Start the auth and `agent-pi` stacks, then restart `auth-server` once so it reads the new client:

```sh
echo "WORKBENCH_SESSION_KEY=$(openssl rand -base64 32)" > .env
docker compose up -d --build      # the app is on http://127.0.0.1:8083
```

Compose has working defaults, and `.env.example` is for running the binary on the host: its `localhost` addresses would point the container at itself.

Set `MODULE_URLS`, as `id=url,id=url`, to show business modules such as tasks (`collab`), agent settings (`agents`, served by `t10-agent-control`) and conversations' workspace files (`sandbox`, served by `t10-sandbox`), and `LIVEKIT_URL` to show calls. The composer has a microphone: the words fill the box as they're heard. It needs the agent URL to be `ai-gateway-agent`, which has speech whenever it reaches `ai-gateway-llm`, and `VOICE_MESSAGES=false` hides it; see ai-gateway's [`docs/voice-messages.md`](../ai-gateway/docs/voice-messages.md). `MODULES_DIR` adds modules from a folder with one file per module, named by its ID and holding its address, such as a mounted ConfigMap. It's reread while running, so a module with its own app appears or goes without a restart. See [`docs/module-visibility.md`](docs/module-visibility.md), section 6. Use `127.0.0.1`, not `localhost`: the redirect in `clients.yaml` matches exactly.

External agent teammates' runners work outside t10 and reach it here, at this service's public address: `POST /runner/v1/...` passes to `t10-automations`' runner routes when `automations` is in `MODULE_URLS`, and `/runner/mcp` to the tool gateway's collab tools when `TOOLS_URL` is set, such as `http://ai-gateway-tools:18095`. `/runner/llm/v1/messages` passes a hosted runner's model calls, with its firing's token, to `ai-gateway-llm`'s Anthropic Messages endpoint when `LLM_URL` is set, such as `http://ai-gateway-llm:18080`. When `sessions` is in `MODULE_URLS`, `/runner/sessions/v1/...` passes a runner's archive calls to `t10-sessions`, for a teammate set to keep its conversations in t10: shipping a session, its position, and its account's deleted sessions, nothing else. When `collab` is in `MODULE_URLS`, `/runner/files/v1/work-items/{id}/files[/{file}]` passes a runner's file calls, with its firing's files token, to `t10-collab`'s same routes: listing, adding, downloading and removing a work item's files, nothing else. They carry no session: the runner key or the firing's token passes through as it came, and the service behind checks it. See t10-agent-control's `docs/external-teammates.md`.

For the frontend alone, run the backend and then `npm run dev` in `web/`.

## Test

```sh
make test                                        # Go and web tests; needs nothing running
(cd web && npm run test:ux)                      # isolated browser UX checks, mocked APIs
(cd web && npm test)                             # the stream reducer, output extraction and Chinese coverage

scripts/e2e-stack.sh up                          # its own Postgres, LiveKit, auth-server, t10-collab and scripted agent
(cd web && npx playwright install chromium && npm run e2e)
scripts/e2e-stack.sh down
```

The stack builds the sibling repos from their working trees and shares nothing with the local Compose stacks. It uses ports 8083, 18081, 18082, 18890, 19800, 7881 and 55433.

Browser tests use a fake microphone, and run no voice agent, so they cover the "no agent" path. A full call needs `t10-livekit-agent` running against the stack's LiveKit, and `agent-pi` with `AUTH_KIND=jwt` and `JWT_AUDIENCE=t10,agent-pi`. Voice still needs a person on a real microphone.

The auth service allows 20 sign-ins per account in 15 minutes, and `--repeat-each` signs in once per repeat. Past that, tests fail at sign-in with "Too many attempts". Running `scripts/e2e-stack.sh up` again resets the limit.

A new interface string needs its Chinese in `web/src/lib/zh.ts`, or `npm test` fails.

## Layout

| Path | Owns |
| --- | --- |
| `internal/session` | Cookie, code flow, token refresh under a row lock, tenant switch |
| `internal/proxy` | Passing calls to `/agent` and business modules. Routes by session ID only when `AGENT_URLS` names harnesses directly. No business rules |
| `internal/voice` | Room admission |
| `internal/server` | Routes, same-origin checks, content security policy, the built app |
| `web/src/conversation` | Stream client, reducer, transcript, composer |
| `web/src/results` | Results panel, and finding outputs in replies |
| `web/src/call` | LiveKit room and call bar. `useCall.ts` holds a third copy of the room contract's names |
| `web/src/tasks` | People's work |
| `web/src/shell` | Sidebar, routing, Home, settings |
| `web/src/admin` | Administration, for tenant admins: people, organization, running agents, security and activity, from the auth service's tenant routes through `/api/org/<tenant>/`. Modules add their settings with `admin` in their `WorkbenchModule`, on a built-in tab or one of their own. The auth service and each module check every call |
| `web/src/modules/agents` | Which of the platform's agents this tenant uses, and its default, from `t10-agent-control` |

`web/web.go` embeds `web/dist`, because Go can't embed a parent directory from `cmd/workbench`.

## Activity payloads

In a conversation, open **Results → Activity** and expand a tool call to inspect and copy its recorded request and response as JSON. Details load on demand and remain available after reload, including archived conversations. Running calls refresh while expanded. These are the recorded model tool-call block and tool-result message, not HTTP transport headers; tool middleware may have transformed arguments before execution. The sibling `agent-pi` must include `session.tool`, which checks session ownership before reading history.

## Contact

Questions, feedback or commercial enquiries: [hi@tacten.ai](mailto:hi@tacten.ai).

## License

Apache License 2.0. See [LICENSE](LICENSE).

## Knowledge documents

When `knowledge=http://t10-knowledge:18050` is present in `MODULE_URLS` and its
manifest responds, the sidebar shows Knowledge and tenant admins get the
Administration → Knowledge tab. Admins create a base, upload files or paste text,
review drafts and processing failures, publish/replace/roll back versions, rename,
unpublish, and use trash/restore. Sources are limited to 10 MiB TXT/Markdown, PDF
with text and DOCX. Members browse/search only published content. Original
sources download as attachments; previews render extracted text as plain text.
Publication is tenant-wide. Semantic search and agent knowledge tools are not
part of this release. Browser lifecycle coverage is in `web/e2e/knowledge.spec.ts`.

Knowledge also supports reusable **document sets**: admins group documents from
multiple bases and members choose a set to browse/search. Documents can belong to
several sets. Base and set selectors intersect; deleting a set never deletes files.
Sets control retrieval scope, not who is allowed to read published content.
