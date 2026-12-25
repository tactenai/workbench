---
title: "T10 Workbench Design"
audience: contributor
kind: design
status: current
summary: "The workbench web app: conversations, team collaboration, administration and architecture."
---

# T10 Workbench Design

Oct 31, 2026 · @Felix Liang

Status: in progress. M1, most of M2, the client side of M3 and M4 on what `t10-collab` has so far are built. See "Implementation status".

## Summary

Build `workbench`, the web client where people work with their t10 agent, on a three-pane layout: conversations, the active conversation, and its results. It is a React app served by a small Go backend, which holds tokens and proxies `/agent`, the auth service, business modules such as `t10-collab`, and voice admission. On the cluster `/agent` goes to `ai-gateway-agent`, which places sessions across agents and replicas. With no gateway it goes straight to a harness such as `agent-pi`.

Five decisions keep it small:

1. **Web first, behind its own backend.** The auth design already reserves a confidential web backend, and the auth service sets no CORS headers. The browser holds a cookie, never a t10 token.
2. **`agent-pi` owns conversations.** The workbench stores no transcript. It adds one table, for its own browser sessions.
3. **One live stream per open conversation.** Prompts are plain requests, and all output arrives on `GET /agent`. Reconnects, a second tab and a restarted agent then follow one path.
4. **Two kinds of work stay two kinds.** "Tasks" means people's work from `t10-collab`. Agent work is shown as "Background work", matching the separation in the collab design. A person moves work between them.
5. **Voice joins the same conversation.** A call happens inside a conversation, not in a separate app, so the workbench needs rooms created on demand.

The client can't ship on what exists today. `agent-pi` has no way to read a past conversation back, and it caps a user at 20 open sessions by default. Milestone 1 closes both. Collaboration also needs three small additions to the collab design, so that a sender knows what a send will do, plus a daily digest, so that work gets noticed outside the app.

## Implementation status

The client is built as far as its sibling repos allow, as of Nov 1, 2026. The `agent-pi` and `auth-server` changes M1 needs are in their working trees, uncommitted.

| Milestone | State | What's missing |
| --- | --- | --- |
| M1 Core conversations | Built. All six exit criteria pass in browser tests, against a real auth service and `agent-pi` with a scripted model | Commit the sibling changes |
| M2 Working results | Built | Tool argument and result summaries, which need `agent-pi` changes |
| M3 Voice | Live calls in a conversation: rooms on demand, the session ID in the room, and a voice turn on a chat session. Tested with a fake microphone, real speech services and a scripted model | Voice messages. No person has tried a call, and no real model has answered one |
| M4 People's work | Tasks, offers, sending, comments, shared lists, claiming, notifications and manager visibility built | Departure queue and daily digest, which `t10-collab` doesn't have yet |

Building it changed four things from this design:

| Design says | Built | Why |
| --- | --- | --- |
| The send form states one outcome, from `relation` | It states both outcomes, until `/v1/people` returns `relation`. The result shown is the service's | `relation` doesn't exist yet |
| Sign-in names no tenant | Someone in several tenants picks one on the auth service's hosted page, before a code is issued. A link to a tenant skips that | See [`sign-in-and-landing.md`](../../auth-server/docs/sign-in-and-landing.md) |
| Sign-out ends the session | It ends every t10 web app in the browser, and the browser's sign-in, through a one-minute ticket from `auth-server` | See "One sign-out" in [`auth-server/docs/sign-in-and-landing.md`](../../auth-server/docs/sign-in-and-landing.md) |
| `cmd/workbench` embeds `web/dist` | `web/web.go` embeds it | Go can't embed a parent directory |

`session.messages` also leaves out image data and tool results. A harness that reports `images` lists each message's `imageIds`, and a reopened conversation reads each picture through `session.image` and shows it as a thumbnail that opens full size. One that gives only a count shows the count, and each tool shows its name.

Pictures: the composer offers attaching, pasting and dropping images only when the session reports `images`, or reports no capabilities. It takes PNG, JPEG, WebP and GIF, at most 4 per message and 5 MB each, and says which file broke a limit before anything is sent. A sent message shows what this page sent until the transcript's copy arrives. The Home composer has no session yet, so it always offers attaching; an agent without `images` refuses the picture there with a message.

Files: on a session that reports `files` (Ti with a workspace), the composer offers 附加文件 (Attach a file), pasting and dropping any file instead (workspace change `add-chat-uploads`). Each file goes into the conversation's workspace, at `uploads/<name>`, as it's added, through the module that holds workspaces (the `uploads` hook, the sandbox module's), with its progress; Send waits until every upload has finished, and removing a file before sending deletes its upload. It refuses a file over 5 MB or an eleventh before uploading, and says t10-sandbox's refusals in words: the person's uploads at 50 MB, saying that deleting old conversations frees space. The prompt carries a `file` part per file (the agent contract's `files`): a UTF-8 file of at most 50 KB with its whole text, read in the browser, a PDF or docx with the start of its text that t10-sandbox read (`excerpt`), anything else as a note the agent opens with its workspace tools. While the session reports `images`, the message's first 4 pictures also go as pictures. A test chat's files go to its throwaway workspace (`simulated=true`), and the private test chat beside an agent's or a skill's draft attaches them the same way (`conversation/attachments.tsx`, which both use); a teammate's test run doesn't, since it isn't the admin's conversation. A sent message shows a chip per file, `sales.xlsx · 2.3 MB`, which downloads it from the workspace where the conversation's files can be read. A session without `files` takes pictures only, as above. A conversation started with files alone is titled from the first file's name. Home has no session yet, so the first file attached there creates the conversation, unseen, and uploads into it; sending titles it and sends the message there, and while files are attached the agent can't be changed, since they're in that agent's conversation. An agent without `files` takes pictures there only. One never sent stays empty, out of the history, and its files go after a day.

## Goals and non-goals

The first release gives a signed-in person one place to work with their agent and their teammates' work.

**Goals**

- Hold long-running conversations with an `agent-pi` agent, with live progress, steering and stop.
- Keep work safe across a closed tab, a dropped network or an agent restart.
- Let a person move between typing, voice messages and a live call in the same conversation.
- Show everything that needs a person in one place, from agents and teammates, without merging the two kinds of work.
- Sign in once through the auth service, and act only inside the active tenant.

**Non-goals for the first release**

- A new agent runtime, model routing or tool execution in the client. `agent-pi` owns those.
- Platform admin screens. Those are in the platform console, `t10-console`. A tenant's own administration is here, under Administration, and calls the auth service's tenant routes with the admin's token.
- Native mobile. The mobile app remains the authenticator.
- Third-party plugins, a skill marketplace or an app store.
- Sharing a conversation between people. A teammate gets a result as a task instead, because sessions belong to one user in `agent-pi`.

## How it connects to t10

The workbench is the first user-facing client on a stack whose runtime parts already exist. It adds one new service and no new source of truth.

```mermaid
flowchart TB
  browser["Workbench in the browser: session cookie, never a t10 token"] -->|session cookie| backend
  browser -->|room token, audio| livekit["LiveKit server"]
  mac["t10-mac-client: voice test harness"] --> livekit
  backend["Workbench backend (new): holds tokens, proxies calls, adds trace headers"] -->|code flow, refresh| auth["auth-server"]
  backend -->|user token, /agent| gw["ai-gateway-agent"]
  gw --> pi["Harnesses: agent-pi, agent-ti"]
  backend -.->|user token, once built| collab["t10-collab: not built yet"]
  livekit --> lka["t10-livekit-agent"]
  lka -->|grant-scoped token, for voice turns| pi
```

Every service still verifies tokens itself. Only call audio bypasses the backend, because it is media over WebRTC with its own room token.

| Component | State today | What the workbench uses |
| --- | --- | --- |
| `auth-server` | Built. External security review still to do | Hosted sign-in, tokens, `/v1/me`, room admission |
| `agent-pi` | Built. The `assistant` agent has a weather skill and no MCP servers | Sessions, streaming events, steering, background tasks |
| `t10-livekit-agent` | Built. The `agent-pi` path has run with simulated microphone audio, not yet with a person on a call | Live calls and voice messages |
| `t10-collab` | Built through rollout step 3, and step 4 apart from departures. Not for real users until departures ship | Inbox, tasks, shared lists. Its design leaves the client to a later project, and this is that client |
| `t10-mac-client` | Built | Nothing at runtime. It remains the reference for room behaviour |

## Interface design

The workbench takes its layout from WorkBuddy, its progress and steering from Claude's Cowork, and its one-box simplicity from ChatGPT. All three put a conversation at the center and a list on the left.

| Product | What it does | What the workbench takes |
| --- | --- | --- |
| [WorkBuddy](https://www.workbuddy.ai/docs/workbuddy/Quickstart) | A sidebar of tasks grouped by workspace, a conversation area, and a right panel for artifacts, files, changes and previews. Tasks run in parallel | The three panes, and switching between running work |
| [Claude Cowork](https://support.claude.com/en/articles/13345190-get-started-with-cowork) | Chat and Cowork share one message box. Step-by-step progress, steering mid-task, three approval modes, and sessions that run on after the app closes | Visible steps, steering, and work that outlives the window |
| ChatGPT | History in a sidebar, projects, a side-by-side canvas, and voice started from the composer. From memory: OpenAI's pages refused the fetch | A calm empty state, and voice inside the composer |

```text
+------------------+-------------------------------------+-----------------------+
| Sidebar          | Customer brief               Results | Results panel,       |
|                  |-------------------------------------| can be hidden         |
| New conversation |            [Draft a one-page brief] |                       |
|                  |                                     | Outputs  Background   |
| Search           | Done: load_skill                    | Activity              |
| Tasks and inbox  | Running: crm_get_account            |-----------------------|
|                  |                                     | Customer brief        |
| Pinned           | Here is the first draft. It covers  | Rendered preview of   |
|   Quarterly      | the account history and the open    | the selected output,  |
|   review         | questions.                          | with copy and         |
|                  | (streams here as it is written)     | download              |
| Recent           |                                     |                       |
| > Customer brief*| [Customer brief: open in Results]   | +-------------------+ |
|   Weekly report  |                                     | |      Preview      | |
|   Travel plan    | (Queued: use the EU account)        | +-------------------+ |
|                  | +---------------------------------+ |                       |
|------------------| | Add to this run...              | |                       |
| Your name        | | Attach · Voice · Profile   Stop | | Usage, admins only    |
| Tenant, settings | +---------------------------------+ |                       |
+------------------+-------------------------------------+-----------------------+
```

Main window, wireframe with sample content. `*` marks a running conversation.

The composer is the emphasis because it carries the state of the work. Send becomes Stop while the agent runs, and a typed message joins the run.

### Screens

| Screen | Contents |
| --- | --- |
| Sign-in | The auth service's hosted page, reached by redirect |
| Home | Composer, suggestions, then For you to confirm, then Needs you and Waiting on others, then recent conversations with finished ones first. See [`first-screen.md`](first-screen.md) and [drafts](#drafts) |
| Conversation | Transcript, activity lines, composer, results panel |
| Live call | A call bar over the same conversation, with state, live caption, mute and end. It starts from the composer, on Home as a new conversation. The call belongs to the shell, so it goes on while the person opens other pages, where the bar shows with a way back. A conversation started by voice takes its title from the first thing said, and one that ends with nothing said is deleted |
| Search | Conversation titles first. Full-text search needs a transcript index, so it comes later |
| Tasks and inbox | Offers, then owned, sent and collaborating tasks, work groups (collab's) and a work group view, from milestone 4. See [Teams and hand-offs](#teams-and-hand-offs) |
| Settings | Language, theme, tenant, browser notifications, and a module's own cards, such as 记忆 (Memory). Account security links to the auth service's `/v1/account`. Admins get links to Administration, and platform admins to the platform console |
| Administration | Tenant admins, and someone a module lets open its own tab, such as a memory curator. See "Administration" below |
| Memory | Spread over the pages it's about, not a menu entry. See [Memory](#memory) |
| No tenant | An account in no tenant, such as a platform admin's, can't open anything here. It gets a page saying to ask for an invitation, a link to the console for a platform admin, and Sign out |

### Administration

Everything a tenant admin runs is on one page, `/t/<tenant>/admin`. The auth service's `/admin` sends tenant admins to `/admin` here, which opens their active tenant's page. The sidebar shows the entry to admins, and to someone a module's own tab lets in (`allowed` on its `admin`, such as memory's curators), who then sees that tab alone. Every call is still decided by the auth service or the module.

The page holds settings, not second copies of pages already in the menu: the Knowledge library and the Skills library open from the sidebar only. Its tabs come in four groups, set apart by a thin divider: People, Organization and Roles; Security and Partner sign-in; Agents and Model keys; then a module's own tabs, such as Data, and Activity last.

| Tab | Contents | From |
| --- | --- | --- |
| People | Members with their names, role, status, manager and unit. Invitation links, and one-time reset links. Each active member's Roles button gives and takes back business roles | Auth service, through `/api/org/<tenant>/` |
| Organization | The tenant's Start page (where members start after signing in; with no app besides Workbench it shows Workbench, disabled), then departments and teams. `collab`'s "Who can see tasks" sits above them | Auth service, and `t10-collab` |
| Roles | Business roles: sets of permissions that deployed modules declare, made by hand or from a module's template. Each role edits its name, description, on or off and permissions, sending the revision it opened with. Permissions whose module isn't deployed show apart, kept or cleared by the admin. A role's name grants nothing; only the built-in Admin opens this page | Auth service, through `/api/org/<tenant>/roles` and `permission-catalog` |
| Agents | Which of the platform's agents this tenant uses, and its default; an agent reached only through its own app, such as a module's own agent, is listed without a switch. Each agent opens its page, `/t/<tenant>/agents/<agent>`: its access, links to its skills and connectors, and **Customize**, where the platform allows it (`customizable` from `t10-agent-control`, which it allows only for an agent whose pools send their tools through the gateway, `tools_via_gateway`: Pi Assistant as much as Ti, and Workbench names neither; never an agent outside t10), with Instructions (and the short text for calls), Tools by owning module (every tool on until turned off, or **Only the tools you choose**, an allow list that a tool the platform adds later doesn't join), Skills, Model, **What it can do** (能做什么) and History tabs, a private test chat on the admin's draft, Publish with a reason, Revert and Reset ([`t10-agent-control/docs/tenant-agents.md`](../../t10-agent-control/docs/tenant-agents.md)). An agent teammate's page, `/t/<tenant>/teammates/<id>`, has the same editor on its own configuration, with Instructions, Tools (new teammates start on an allow list holding only the tools every teammate keeps, shown locked on, plus the agent's shared connectors ticked in **New agent teammate**; an external teammate, whose agent keeps no tools, starts with every tool on, all ticked at first; connectors each person signs in to are named there as not for a teammate. Turning a module off while every tool is on lists its tools one by one when it holds a kept tool, since control refuses an off that matches one), What it can do and History, its one-line description (用途), which with its name is who it says it is and saves at once, and **Try as {name}** (以{name}身份试运行) in place of the test chat. Agents working for someone now, each with Stop. Proposed: a reason on each change, the automations that use an agent before it's turned off, and the platform's changes that affect this tenant | `t10-agent-control` as module `agents`, the auth service's grants, and `t10-automations` |
| Security | Require a second factor. You can't turn it on without one yourself | Auth service |
| Partner sign-in (合作伙伴登录) | Only where `auth-server` serves partner sign-in: it answers `404` for the adapter list when `AUTH_PARTNERS` is off, and the tab stays hidden. Partners the tenant trusts, 启用 or 已停用, each with its launch URL and, for an adapter that starts at the partner, its callback URL to copy. The form draws each adapter's settings from `auth-server`'s description (label in the reader's language, type, required, secret), so a new adapter needs no Workbench change. A secret shows only 已设置 and when, with an empty field to replace it. Then the rule for new users, allowed email domains, required claims, trusting the partner's second factor, and the claim map under 高级. A refusal shows beside the field it names. 检查配置 shows what the partner's check found, or the setting to fix. 关联账号 links a member to the partner's subject, and removes a link after a confirmation. A change `auth-server` answers `mfa_needed` asks to sign in again with a second factor (`/auth/login?stepup=1`), keeps the change in the tab's session storage meanwhile, and sends it once on return | Auth service, through `/api/org/<tenant>/partners` and `partner-adapters` |
| 组织记忆 (Org memory) | The org's memory for curators (`memory:curate`): records with add, edit, pin, retire and restore, and 待审核建议 (Suggestions to review). Tenant admins also get 记忆设置 (Memory settings): each scope on or off, the limits, the context budget, auto-apply for personal memory, and counts of records per scope, never their text. Curators who aren't admins see this tab alone | `t10-memory` as module `memory` |
| A module's own tab | A module with many settings. It sits after the built-in tab it names in `after` (Model keys after Agents), or in the last group before Activity (Data). Where its module is down, the tab says so by its own name | That module |
| Activity | The tenant's audit log. Proposed: one timeline with its agent setting changes and the platform's changes that affect it, combined by the shared fields in `contracts/audit/`, with names looked up at the auth service | Auth service, and `t10-agent-control` |

A module places its settings with `admin` in its `WorkbenchModule`: `joins` puts its cards on a built-in tab, and `label` with `icon` gives it a tab of its own. The page names no module. `ARCHITECTURE.md` explains the choice under "Administering a module".

### An agent's reach and its tests

Built December 2026 (workspace change `improve-agent-setup`).

- **What it can do** (能做什么, `ReachView.tsx`) lists every tool the agent's harness offers in this tenant (`skills.tools`, with each tool's owner), with one verdict each, the first that applies: off in this agent (never a kept tool), denied by policy (naming the rule), not for a teammate (a connector where each person signs in), needs approval (naming the approvers), needs connecting (a per-person connector the viewing admin hasn't connected), kept on by the platform, or offered. A kept tool beats the configuration's lists, never the tenant's policy, which the tool gateway still applies to it. `reach.ts` is a pure function over what each owner serves (the configuration and kept tools from t10-agent-control, the tenant's policy, its connectors and the admin's connections), with the same tool-list rule as the workspace's `contracts/agent/tool-lists.json`; it enforces nothing. Each "no" links to where it was set. While the admin edits a draft, verdicts the draft changes are marked. A teammate's page lists its business roles beside the view, since modules check them on every record. In allow mode, a tool that wasn't there at the last publish is marked new: nothing on the server records the tools at a publish, so the browser that published keeps that list in local storage, and in another browser no tool is marked new.
- **Test chats say whether they're simulated.** The test panel reads the session's `metadata.simulate`. A harness that simulates draft conversations (agent-ti) gets 模拟运行：不会更改或发送任何内容 (Simulated: nothing is changed or sent), and each tool call whose recorded result says `simulated` is marked, a simulated proposal as not checked. Any other harness gets **Real effects**.
- **Try as a teammate.** The teammate page's **Try as {name}** sends the admin's text, or a record reference such as `collab:work_item:wi_1`, to t10-automations' `POST /v1/admin/automations/{id}/test` for the teammate's intake automation, and opens the run it starts in the test panel. The run is the teammate's own, on its account and the admin's draft, simulated; the admin reads it as its observer and can't write in it, so each message is a new try.

### The session archive

With `sessions` in `MODULE_URLS`, the folder `web/src/modules/sessions` brings `t10-sessions`, the session archive (the workspace's `contracts/sessions/`), in through two module-neutral slots and Administration:

- **A detached conversation.** Its replica was removed, so `ai-gateway-agent` lists it with `detached: true` and answers `410 session_detached` for it. The conversation page hands it to the first module with a `DetachedSession` page. That page shows its history from the archive, read only, with 继续对话 (Continue conversation). Typing a message continues it first, with `session.create` and `continuesFrom`, then sends the message in the new conversation and opens it. One already continued opens its continuation. Without the module, the page says the conversation is gone.
- **Administration → 数据保留 (Data).** A tenant admin sets how long conversations are kept, confirming how many a shorter period deletes now. They can place and lift legal holds on a member or the whole tenant, export or delete a member's conversations, export the whole tenant's, and see each deletion pending on servers until it's done. Every change takes a reason, and the archive asks for a second factor from the last 15 minutes.
- **Settings → 您的对话 (Your conversations).** `PersonalSettings` gives each person a download of their own conversations.

### Composer states

| State | Input does | Main button |
| --- | --- | --- |
| Idle | Starts a run | Send, or, with nothing typed and voice on, start a call |
| Running | Adds to the run, and shows a queued chip | Stop. A menu offers stop and send instead |
| Waiting, no events for 60 seconds | Stays enabled | Retry |
| In a call | Typed text still joins the conversation | End call |
| Reconnecting | Keeps the draft, and sending is paused | Disabled, with a status line |
| Signed out or no access | Keeps the draft, unless another account signs in here | Sign in again |

### Rules

- **Words for work.** "Tasks" is only ever people's work. Agent tasks are "Background work", so the two can't be confused.
- **Input methods.** Enter sends only when no IME composition is active, because most users will type Chinese. Shift+Enter adds a line.
- **Safe rendering.** Model output is sanitized Markdown with no raw HTML. Text from teammates is plain text.
- **Small screens.** Below 900 pixels the results panel becomes a sheet, and below 600 the sidebar becomes a drawer.
- **Accessibility.** The transcript announces finished messages only, not each delta. Every action works from the keyboard.
- **Results.** A long code block, table or document in a reply opens as an output. Until a file service exists, outputs are parts of messages, not files.
- **Local folders.** Web can't offer WorkBuddy's or Cowork's folder access. The agent runs in a container, so this waits for the desktop question below.

## Team collaboration experience

Collaboration succeeds or fails at the handoff, so the workbench is built around two questions: what needs me now, and who am I waiting on? People should never have to wonder who holds a piece of work.

Four principles follow:

1. **A person carries work across the line.** The agent can draft, but a person sends and accepts.
2. **Know the result before you press send.** A send may need acceptance or may take effect at once, so the screen says which.
3. **Nothing waits in silence.** The rule from `text-voice-ux.md` applies to people too. A handoff shows who holds the work and for how long.
4. **One attention list, two sources.** Home mixes agent and teammate signals. The data stays apart, as the collab design requires.

```text
+----------------+------------------------------------------------------------+
| > Home         | [ Ask your agent, or add a task                          ] |
|   Tasks      2 |                                                            |
|   Teams        | Needs you                                                  |
|                |   Ada wants to hand over Renewal quote                     |
| Conversations  |                                 Accept · Decline · Ask     |
|   Customer     |   Carol assigned you Budget review, due Friday             |
|   brief        |                                 Open · Hand on             |
|   Weekly       |   Your agent finished Customer brief                       |
|   report       |                                 Open · Send as task        |
|                |                                                            |
|                | Waiting on others                                          |
|                |   Bob has not answered Supplier list   3 days · Withdraw   |
+----------------+------------------------------------------------------------+
```

Home, wireframe with sample content. Each row opens the task or conversation it came from. Only the list is shared.

Home ships in M1 with finished conversations only, and task rows join in M4. It replaces the greeting and starters once a person has anything to act on.

### Moving work between agent and team

```mermaid
flowchart LR
  subgraph out["Agent to team"]
    direction LR
    result["Agent result: a reply or output in your own conversation"] --> send["You: review and send"] --> task["Task for a teammate: an offer or an assignment, holding plain text only"]
  end
  subgraph back["Team to agent"]
    direction RL
    item["Task you can edit: text may come from anyone on the item"] --> start["You: preview and start, marked as data"] --> conv["New conversation: private to you, with a chip linking back to the task"]
  end
```

A person carries work across the line in both directions. Nothing syncs by itself: finishing agent work never changes a task.

**Send as task** sits on every reply and output. It opens a form with a suggested title and the text converted to readable plain text, because tasks render no Markdown. The person edits it, chooses a teammate and sends. The conversation itself is never shared, and a teammate needs nothing but the task.

**Work on this with my agent** sits on any task the person can edit. It starts a new conversation with the task text wrapped as `<module_record>` data, after a preview. A teammate's words would otherwise reach the model as the user's own instruction, which is the injection risk the collab design holds for phase 5. Read-only manager access doesn't offer this action.

The new conversation stores `ref`, such as `collab:work_item:wi_ab12`, in its `metadata` at `session.create`. Older conversations hold `workItemId`, which the chip still reads. That gives a private chip back to the task, with no new table and nothing stored in `t10-collab`. If the task has gone, the chip says so.

### Sending

The UI has two verbs, because "send" hides what happens next. **Hand over** is `mode=transfer`, and **Share** is `mode=share`. The form states the outcome before the button is pressed.

| Recipient | Action | Line above the button | After sending |
| --- | --- | --- | --- |
| Peer | Hand over | Bob needs to accept. You keep it until then | Waiting for Bob |
| Peer | Share | Bob needs to accept. You both own it after that | Waiting for Bob |
| Someone beneath you | Hand over | This assigns it to Bob now. You stay on as a collaborator | Assigned to Bob |
| Someone beneath you | Share | This assigns it to Bob now. You both own it | Assigned to Bob |

- **The service still decides.** The line comes from a new `relation` field, and the screen shows the result the service returns, even if the org just changed.
- **Undo.** The client holds the request for 5 seconds with an Undo action, because an assignment can't be withdrawn. Closing the tab in that window cancels the send.
- **Choosing a person.** Recent teammates come first. Each row shows display name and unit, so two people with one name can be told apart.
- **Working alone.** Personal tasks work with no teammates. An empty picker explains that a tenant admin sends invitations.

### Receiving

| What arrives | Actions | Notes |
| --- | --- | --- |
| Offer to hand over | Accept, Decline, Ask a question | Ask adds a comment, which a recipient may do before answering. Decline warns that access ends |
| Offer to share | Accept, Decline, Ask a question | The card says the sender stays an owner |
| Assignment | Open, Hand on | No decline, by design. The card names who assigned it, and comments stay open for pushing back |
| Offer after someone left | Accept, Decline | The card says why: "Ada left, and this needs an owner" |
| Unowned list item | Claim | Shown as open for anyone on the list, not as an offer |

A declined offer returns to the sender with its reason, on Home, so a refusal can't be missed.

### Noticing work

The largest gap is outside the app. The collab design sends no push or email, so an assignment can sit unseen while its sender assumes it landed. The workbench reduces this in three ways:

- **While a tab is open:** a sidebar count and tab title count, plus a browser notification if the person opts in. Background tabs may poll late.
- **On return:** Home lists everything that changed, grouped by item, and opening an item marks it read.
- **For the sender:** Waiting on others shows how long each offer has waited. It shows no read receipts.

These only reach someone who already has the app open or comes back to it. The daily digest reaches everyone else.

### Daily digest

Each person gets one private message on working days in the chat tool their tenant already uses, carrying counts and a link back to Home. It says "2 offers to answer, 1 task due today", and nothing is sent when nothing needs them.

**Decisions**

| Question | Decision | Why |
| --- | --- | --- |
| Who sends it | A small `t10-notify` service, reading each module's attention counts | A tenant connects its chat tool once, however many business modules it uses. The workbench holds no task data. See "Digest" in `../../contracts/module/README.md` |
| How it reaches one person | A chat app installed by the tenant, sending a private message | WeCom and Feishu group webhooks post only to a group, which would show one person's work to everyone in it |
| How a person is matched | They prove it once, by signing in to the chat tool | The auth design bans using sign-in names to contact anyone. Feishu's own docs warn that its email and phone fields aren't verified by the user |
| What it contains | Counts and a link, with no titles or names | Task text stays inside t10, and the message is still enough to bring someone back |
| When | Once on working days at 09:00, tenant time, defaulting to `Asia/Shanghai` | One predictable message is easy to accept. Per-event messages would train people to mute it |
| What it covers | Offers to answer, new assignments, tasks due or overdue, declined offers, and offers waiting over 2 days | Agent results stay on Home, because `t10-collab` must hold no link to `agent-pi` |

**Setup**

1. A module admin connects the tenant's chat app in the workbench, entering its app ID and secret.
2. A person opens Settings and chooses Connect. The workbench shows a QR code and a link, valid for 5 minutes, holding a single-use state value.
3. They open it in the chat tool, and its OAuth flow returns their ID to `t10-notify`. The state value ties that ID to the signed-in person.
4. Settings shows the connected name, with Disconnect and a pause switch. Nobody is enrolled by default.

**Each day**

1. `t10-notify` finds people whose send time has passed, with no digest logged for that day.
2. It reads `GET /internal/v1/attention` from each module, which counts through that module's `policy`, so a digest can't show what the person can't see.
3. It sends through one adapter per chat tool, then records the result. A failure retries on the next sweep.
4. Vendor deduplication, through WeCom's `enable_duplicate_check` and Feishu's `uuid`, stops a retry arriving twice.
5. The link opens Home at `/t/{tenant}/`, through normal sign-in. It carries no token.

**When it stops working**

If the tool reports that a person can't be reached, the connection is marked stalled and sending stops. Settings and Home then tell the person, so a silent digest never looks like an empty day. `t10-notify` stops a digest once the auth service reports that someone has left the tenant.

**Chat tool support**

| Tool | Private message | Identity | Status |
| --- | --- | --- | --- |
| WeCom | App message to one `userid` | OAuth link, then code to `userid` | Confirmed in official docs. The member must be in the app's visible range |
| Feishu | App bot message to one `open_id` | OAuth, then `user_info` | Confirmed, except the code exchange page, which wasn't opened |
| DingTalk | Not confirmed | Not confirmed | Its developer pages couldn't be read. Check them before promising it |

The first adapter is whichever tool the first real tenant uses. If that's undecided when the work starts, WeCom goes first, because more of its path is confirmed.

**Alternatives considered**

| Option | Why not |
| --- | --- |
| Group webhook | No admin app needed, but both tools confirm it's group-only, so it can't be private |
| Match people by email or phone | No connect step, but sign-in names are unverified, so a claimed address could route someone's digest to a stranger |
| Email | Needs verified addresses and a mail provider, and the auth design keeps t10 free of both |
| Native mobile push | The mobile app is an authenticator, and the auth design rules out push for now |
| One message per event | Faster, but noisy. It can return later for assignments alone, through the same adapter |

### Working together on a task

- **Who is on it.** Owners and collaborators show together. Owners have equal rights, so the UI never implies a lead.
- **Live enough.** An open task polls its `events` about every 15 seconds, so a comment appears without a reload.
- **Two people editing.** On `409 version_conflict` the typed text stays on screen. Changes to different fields merge and retry. Changes to one field show both versions, and the person chooses.
- **The task page, in order.** The title comes first, then the task's status line and its stage card, then the description, Activity and the sidebar (workspace change `improve-task-page`). The description reads as Markdown (`TaskDescription.tsx`), as an agent's reply does; its editor clicks it, or its Edit button, to change it in a box that grows with it, and an empty one offers **Add a description**. The bar says nothing about saving until there's something to save: then it shows "Unsaved changes · Draft kept on this device", Discard draft and Save. A task with no due date reads **No due date** (无截止日期) with **Set a date**; one with a date has Clear. An actor that is neither a person nor an agent account, such as collab's sweeper (`system:sweep`), reads **System** (系统). Activity's times read how long ago, within a week, and the date after, with the full date and time on hover, kept to the top right of their line. In Chinese, the web kit's `t()` puts a space between Chinese text and a Latin name or stage put into it ("由 sample-member 负责"), so no string writes those spaces itself.
- **A task's files.** The sidebar's **Files** (文件), beside Links, lists the task's files from t10-collab's `GET /v1/work-items/{id}/files`, newest first, each with its name and size (`report.md · 4 KB`), who added it and when (workspace change `add-task-files`). Clicking one downloads it through the module proxy with the person's own session; collab sends it as an attachment, never as a page. Whoever may edit the task adds files with **Add file** (添加文件), by dropping them on the section, or by pasting while no text box has the focus, one upload per file with its progress (`TaskFiles.tsx`, an XHR in `api.ts`'s `uploadFile`). Workbench refuses a file over 5 MB, or one that would take the task past 10 files, before uploading; a file named like one the person already added replaces it, so it doesn't count. It says collab's refusals in words: the person's files at 50 MB, or the organization's limit, each saying that removing files or deleting old tasks frees space. The account that added a file, and the task's owners, see **Remove** (移除), which asks first. Activity reads "Added file report.md", "Replaced file …" or "Removed file …" (`file.added`, `file.replaced`, `file.removed`), folded like links. A task with no files shows the section only to people who may add one. External agent teammates' runners reach the same routes through `/runner/files/v1/...` (`docs/api.md`).
- **Comments.** A person's show as typed, line breaks kept; an agent account's render as Markdown, through the same renderer as conversations (links ask first, images show as text). The same holds for hand-off reports and notes, questions, answers and move notes (`Said.tsx`). They're in the task's Activity with everything else that happened. Typing @ mentions someone who can read the task.
- **Managed lists.** A member from a linked unit shows "From Sales team", and Remove is disabled with the reason, instead of failing with `managed_by_unit`.
- **Lost access.** A `404` reads "This task is gone, or you no longer have access", because the service doesn't say which.

### Teams and hand-offs

Built December 2026 (workspace change `add-team-handoffs`). A team is a collab work group: its members, its workflow with what each stage hands on, its charter, and the agent teammates whose "Who can send it work" is the team. No service keeps a separate team record.

- **Named Work group.** Collab's shared list is a **work group** (工作小组) everywhere, with or without a workflow: on screen (the Work groups section, Work group settings, Leave work group, a task's Work group), at `/work-groups` (old `/teams` and `/lists` links redirect, keeping their query), and in collab's API, tables, events and agent tools (`/v1/work-groups`, `work_group_id`, `work_group.*`), since the workspace change `rename-list-to-work-group`. Workbench calls only the new names, and collab no longer takes the old ones (`fix-team-lifecycle`). The name keeps it apart from the Organization tab's units, whose kind `team` is auth-server's and keeps its name. An org unit a work group links to is a **unit** here ("Linked to Finance", "From a linked unit").

- **What a stage hands on.** The workflow editor on a work group's page gives each stage outputs: a title, a kind (text, one of a set of values, number, yes or no, or link) and whether a pass must fill it, at most 12. A new output's key comes from its title; a saved one keeps its key. Everyone on the work group sees what each stage hands on in its card on the flow; only an owner edits.
- **The workflow as a flow.** A work group's page draws its workflow left to right (`WorkflowFlow.tsx`): a start, a card per stage with its holders, what it hands on, its guide, whether it may be skipped and its open tasks, then done. Each way back is a thin grey dashed line under the stages, in its own lane so two never cross. A task's page draws the same flow, smaller (workspace change `improve-task-page`): the stage it's at is filled with the accent and tagged **Now** (当前), the stages passed step back with their check, the line is solid up to the current stage, and only the current stage's way back is drawn (`backsFrom`). On a phone (600px or less) a task shows its stages top to bottom instead (`StageSteps`), so nothing scrolls sideways; a work group's page scrolls the flow sideways.
- **A workflow that branches.** When a stage names its ways (`next`, workspace change `add-workflow-branches`), the flow becomes a graph (`layout.ts`): each stage's column is its longest way from the first stage, ways at a split stack in rows, and an SVG layer draws the lines, measured from the laid-out cards and again whenever a card or the diagram changes size. Lines are square with rounded corners and bend only in the gaps: a split forks just after its stage, with each way's "when" as a label on its own line; a join meets just before its stage; a way that would run through a stage goes along the gap above or below it. Ways back leave from under their stage and come up under the earlier one, along lanes under every stage, or down the gap beside a stage that has another under it. A workflow without ways is drawn in one row, as before. On a task, only its stage is marked, since collab doesn't say which way it came, and "Stage N of M" counts the graph's columns, as the Tasks list's chip does. At a split the holder gets one "Pass to …" button per way, with its "when" under it, and the history names the way ("Triage → Design · it's a feature").
- **The workflow editor.** A work group owner edits on that flow on its own page, `work-groups/{id}/workflow` (`WorkflowEditor.tsx`), reached from "Edit workflow"; Save and Cancel go back to the work group's workflow, and leaving with unsaved changes asks first. Pick a stage to change it in the panel below, drag a stage to reorder it (or use the panel's earlier and later buttons), and add one with the + between two. The start holds the workflow's settings: the lead, how many times a task may go back, and whether new tasks start at the first stage. Each stage's "Where it goes next" says its routing as sentences: when it passes it goes to the next stage or another later one, or "Let its holder choose between ways" gives up to 4 ways, each to a later stage with a "when"; if it needs changes it goes back to an earlier stage; and it may be skipped when something holds. A way's label on the canvas opens the stage it leaves from, and reordering drops any way that no longer goes forward. A stage with no ways of its own that would pass, by list order, into another way of a split before it (Fix into Design, when Triage splits into the two) is flagged "to check" without blocking Save, with one click to send it to a stage that way leads to, where the ways meet, or to keep going on purpose, which saves the way. A stage missing a name or a holder, a "one of" output with no values, a split with a way that has no "when", a way that isn't to a later stage, or a stage nothing passes to, is marked on its card and keeps Save off. A work group with no workflow starts from a template: build, review, test and approve; do, then approve; or blank. Closing with unsaved changes asks first.
- **New work group.** The Work groups page's **From a template** (从模板创建), for tenant admins only, makes a work group in steps (`Teams.tsx`): the work group (a template as cards, the name, the lead and the people), its agent teammates (each one's name and where it works: an agent in t10, or one beside the code through a runner), and a review that draws the workflow with the teammates in it and lists what Create makes. A role whose instructions work in the repository starts on an agent beside the code, and is warned when moved to one in t10, which can't reach it. When any teammate works beside the code, Create is followed by Connect runners: one runner key each, and one script that clones the repository once per teammate and starts their runners, with each teammate's row turning connected when its runner calls in.
- **An agent's turn ends in a move.** An agent teammate's turn on a task ends when it passes the task on, sends it back, asks someone, or sends it (the intake instruction says so). A run that ends with the agent still holding the task needs a person, and collab marks it from t10-automations' run results (its `docs/workflows.md`, "When an agent's run ends"): **stopped without acting** (停下未处理) for a done run that did nothing, **stopped by {person}** for a run someone stopped, and **run failed** or **run skipped** with t10-automations' reason code in words, such as "it ran too long" or "no runner took it". `agentState.ts` works out each agent-held task's state from collab's single read (`working`, open questions, the mark), with its runners and paused teammates; only a task's own page also reads t10-automations' runs on it (every run for a tenant admin, a teammate's for the person its notices reach), to show a run that's going and to stop it. Boards and lists read no runs, so everyone on the work group sees the same state. Home's "Needs you" lists the tasks whose mark names the person (`view=stalled`), worded by the mark: "{agent} stopped without acting on {task}", "You stopped {agent} on {task}" (the mark of a stopped run names who stopped it, and tells nobody), "{agent}'s run failed on {task}" or "…was skipped on {task}"; the bell labels the notice the same way from its detail. Board cards carry it as a badge; above the board, **Nobody is working on these** lists them; the task says what happened, with **Resume {agent}** (让{agent}继续), **Nudge**, and a link to its runs. Resume calls collab's `POST /v1/work-items/{id}/resume`, which wakes the agent with no comment, in the conversation it had on the task, and puts "Resumed an agent teammate" in the history. It's offered only where a run can start: a teammate whose permission ended (`consent_ended`, `grant_refused`, `not_teammate`) gets **Reconnect it**, leading to its page; one that used today's runs (`daily_limit`, under a day old) says so; paused and runner-less teammates have their own states. **Nudge** is a comment that mentions the agent and so wakes it with the note in its brief. A run someone can see can also be stopped while it goes: **Stop the run** calls t10-automations' `POST /v1/firings/{id}/stop`, which cancels a run in t10 within seconds and has a runner kill its agent at its next heartbeat, within 30 seconds, with its grant revoked meanwhile, so it can't pass the task to the next stage. The task stays with the agent at its stage, reads "{person} stopped {agent}'s run", and can be resumed or nudged. Intake automations take `work.resumed`, and a teammate page whose intake lacks it, or the instruction's resumed line, offers to bring it up to date. The teammate page lists **What it holds now**. A list read doesn't carry `working` or the mark, so the board and Home read each agent-held or marked task once more, sharing the task page's cache.
- **A stage's gates.** Each stage in the editor has a Gates (关卡) section (workspace change `add-workflow-gates`): "Only people hold this stage", and with it "Approvals needed" (2 to 5 different people); "Not held by whoever did", a pick of earlier stages; "Pass only when", the values each of the stage's choice or yes/no outputs must have; and, on a stage that may be skipped, "Only people may skip it". All are off until an owner turns one on, so a route of agents runs with no person in its path. The editor repeats collab's save checks (`gates.ts`): an agent on a people-only stage, approvals beyond the holders, or a condition on an output the stage no longer has is a problem that keeps Save off, and a stage every one of whose holders also did a stage it's kept apart from gets a warning, as its tasks would go to the lead. Removing or changing an output drops the conditions on it. In "Where it goes next" each way of a split may be "Only when" a choice or yes/no output, or the task's priority, has one of the ticked values; with any way checked exactly one is "Otherwise" (否则), and the canvas labels those lines with their condition. A new output's key is made from its title on save, and its conditions follow it.
- **An agent as lead.** The lead picker in the workflow's settings lists the work group's owners who are people, then its agent teammates (workspace change `add-agent-coordinator`). An agent lead, the coordinator, adds "Escalate to" (升级给), an owner who's a person, and "Autonomy per task" (每项任务的自主次数, 1 to 20, default 5), with a line saying what it does: it gets what needs the lead, may resume, move and start tasks, and each of those, or a task coming to it, uses one unit; when they're used up the task goes to the person, and a person acting on the task gives them back. The editor repeats collab's lead checks (`coordinator.ts`): no person to escalate to, or an agent whose intake doesn't take the work group's work (read when the admin may read it), is a problem that keeps Save off. The work group's workflow facts say who coordinates and up to how many times. A task on such a workflow reads "Coordinator: {used} of {autonomy} used" (协调员：已用 {used}/{autonomy}); once its latest move went to the person because the budget was spent, it reads "Escalated: the coordinator's budget is spent" (已升级：协调员的自主次数已用完) with collab's note, and the move in Activity says so. The coordinator's moves and resumes show in Activity under its name, as anyone's do. The Coordinator (协调员) starting point is offered for any new teammate; its intake hears `work.agent_stalled`.
- **Approvals and refused passes on a task.** At a stage that needs several approvals, the task reads "{given} of {needed} approved" (已批准 {given}/{needed}) with who approved, and each holder who hasn't approved gets "Approve" (批准) in place of "Pass to …"; one who has reads that it goes on when enough others do. At a checked split there's one "Pass", as collab picks the way. When a gate refuses a pass (`gate_failed`, `people_only`, `separation_of_duties`, `way_mismatch`, `already_approved`), the pass form stays open with what was typed and says which gate refused it, naming each output by its title; with no form open, it's a toast. An approval reads "Approved it" in the task's Activity.
- **Work waiting for a runner.** For a tenant admin, a stage whose holder works beside the code with no runner connected says "No runner" on its card, on the list, the task and in the workflow editor, and the list and task say that its tasks wait, with a link to the teammate's page to connect one. It shows at once, not when the 15-minute notice goes to the manager.
- **A work group's code host.** On a work group's **Workflow and charter** view, its owners see **Code host** (代码托管, `CodeHost.tsx`), under **Connections** beside the work group's webhooks: **Connect GitHub** (连接 GitHub) adds a hook with a name, and shows once its payload URL (Workbench's public address followed by `/hooks/v1/code/{hook}`) and its secret, with the events to tick on GitHub: Pull requests, Check suites and Check runs. Each hook lists its last deliveries with what each did ("Moved 1 task", "No task links this pull request", "A check on an older commit: nothing moved"), and **Remove** asks first. Plain members don't see the card, and a deployment without `CODE_HOOK_KEY` says hooks aren't set up. Each stage of the workflow editor has **Moves on GitHub events** (根据 GitHub 事件推进): **Pull request merged: pass** (已合并：通过), **A check failed: send back** (检查失败：退回) and **Closed without merging: to the lead** (未合并关闭：交给负责人), with collab's save rules shown before saving (`gates.ts`'s `codeEventProblems`) and a note that nothing moves until a hook is connected. A move a hook made shows in Activity and on the task's hand-off line as GitHub's, "GitHub: pull request merged" (GitHub：拉取请求已合并) or "GitHub: check failed, back to Build", with the note's links clickable. New team's Software delivery template makes Merge, or Approve with a person approving, take `merged`, and Review and Test `checks_failed` (workspace change `add-code-host-events`).
- **Signals: what starts a task.** A work group can start tasks from what happens, without anyone adding them: a teammate's finding, a webhook's delivery or another app's event (t10-collab's `docs/signals.md`; workspace change `add-signals`). Four places show it, and all say *rule* (规则) for collab's trigger. (1) **Start a task when…** (何时开始任务, `Triggers.tsx`), on the **Workflow and charter** view: the work group's rules in order, the first match winning, each in words (`signals.ts`): when it starts a task ("A teammate reports Vulnerable dependency"), which ones it takes ("Severity is high"), what it does ("Starts a task · at Review · at most 20 a day" or "Asks an owner before starting a task") and its latest outcome. Everyone on the work group reads them; its owners add, edit, pause, reorder and remove them. The editor picks the source: **A teammate reports** (队友上报) with a kind of finding, which can be made in place with its name, the sentence that tells agents when to report it and its fields, one of which can say what the finding is about, so a repeat joins the open task; **A webhook arrives** (Webhook 收到投递); or, on a deployment that feeds collab other modules' events, **Another app's event** (其他应用的事件), offered from the `trigger_events` of the modules' manifests. Then the task: its title with `{summary}` and `{field}` in it, the stage, the priority, **Start it by itself** (自动开始) or **Ask an owner first** (先问负责人), and the daily limit. A saved rule has **Send a test** (发送测试), which says the task a sample would start, at which stage and held by whom, and makes nothing. (2) **Connections** (连接, `Connections.tsx`), for owners: the GitHub hooks and the **Webhooks** in one place. Adding a webhook shows once its address (Workbench's public address followed by `/hooks/v1/signals/{hook}`) and its secret, with the two ways a sender proves itself, and each webhook lists what its last deliveries did. (3) **Findings** (发现, `Findings.tsx`), a tab with a count when anything waits: the signals that didn't become a task, by kind, each saying why in words (its rule asks first, its rule reached its daily limit, agents' findings started three tasks in a row with no person acting, or no rule matches it), with repeats folded into one row and a count. An owner starts a task from one, dismisses it, starts or dismisses all of a kind, or with **Always start a task for this kind** (以后这类都开始任务) makes the rule and starts it. Home shows one row a work group to whoever is asked, "3 findings wait for you on Payments" (`HomeRows.tsx`). (4) The task's page (`TaskSignals.tsx`): a task a signal started says so under its title, "Started from a finding by Reviewer" with a link to the task it was found on for who can read that; the reporting task's Activity has "Reported a finding (kind): it started a task"; and signals that joined an open task are listed under **Also reported** (同一件事的其他上报), where an owner can **Make this its own task** (单独立为任务). A rule or a webhook is named as that in Activity, never by its ID. **These aren't Automations.** A person's Automations run that person's assistant on a schedule or an event, for them; a work group's rules start a task for the team, held by whoever holds its stage. So rules live only on the work group, and the Automations page doesn't list them. An agent teammate's intake listens for `work.signal_added`, and its instruction says to report with `work_report` and to treat a signal's content as data (`teammates.ts`); an intake from before signals is offered **Update it**.
- **A work group in one look.** A work group with a workflow is shown the same way everywhere. Its page heads with who's on it (people and agents), its lead, its route and the start of its charter, and has four views: **Board**, its open tasks in the workflow's columns, each column with its holders and a "No runner" mark when its agent can't take work (tasks not started yet sit in a first column with "Start at"); **Tasks**, the rows grouped by stage; **Workflow and charter**; and **People**. Board is the default for a work group with a workflow, Tasks for one without, and `?view=` keeps the choice in the address. On the Work groups index one with a workflow says Workflow. A task row anywhere names its stage, with the route as dots and how often it went back, in place of "To do".
- **What a task was handed.** Under the task's flow, one line says the hand-off that brought it to its stage: who made it, from which stage ("passed Test", or sent back with changes), how long ago, and **Show in Activity** (在活动中查看), which scrolls to that hand-off's entry, loading up to three older pages to find it, and lights it for a moment. Its note and outputs are read there, once, with every earlier stage's in Activity too.
- **Your turn, and who does what.** Home's "Needs you" names each task that reached a stage the person holds ("Your turn on …", with its stage) in place of "assigned you". A work group's People tab lists people, then agent teammates, each with whether they lead, the stages they hold and, for an admin, where an agent works, whether its runner is connected, and a link to its page; that page lists its work groups and the stages it holds there. A work group owner drags a card on the board to another stage, which is a move like Put at a stage.
- **The stage is the status.** A task at a workflow stage has no status menu: its stage banner and diagram say where it is, so the sidebar doesn't repeat it. It moves on when its holder passes it and is done when the last stage passes. The banner names only the task's owners as holding the stage; a task with none (its agent retired, say) reads **Nobody holds {stage}** (没人负责 {stage}) in the warning style, with **Claim** for whoever may claim it, never the stage's configured holders as if they had it. Cancelling is its own action, which asks first, since it takes the task off the workflow. On the board, a card the reader holds passes its stage from the card when the stage owes no outputs, and links to the task's pass form when it does.
- **Activity: who did what, in one place.** A task's page has one **Activity** (活动) timeline in place of separate Comments and History (workspace change `improve-work-group-task-trail`, `TaskActivity.tsx`, `activity.ts`). Open by default and newest first, with the comment box at its top (workspace change `task-activity-newest-first`), it merges collab's comments, events, hand-offs and questions under each actor's avatar: a comment; a workflow move with its stages, who it went to, the note and outputs in a card, a sent-back one in amber; a question with who asked whom and how it ended; and small changes (a link, a collaborator, an edit) one line each, one person's in a row joined. A comment its maker posted up to 5 minutes before their hand-off, with nothing by anyone else between, shows inside that hand-off as its report, since agents comment and then pass. Comments and events page separately, newest first (collab's `order=desc`), so the newest page of each loads first and polling brings new entries in at the top. While one has older entries not loaded, nothing older than its oldest loaded entry shows, and **Show older activity** (显示更早的活动) at the end loads the next older page of both. Entries are merged in time order, so a report still reads as posted just before its hand-off, then shown newest first; a hand-off whose report is just past what's loaded gets it when older activity loads. The workflow diagram shares the events and names each stage's latest mover by time, whatever the order.
- **The charter.** A work group's page shows its charter, with who wrote it. An owner writes or edits it; everyone else reads it. Every holder's brief carries it.
- **Passing with outputs.** On a task at a stage with outputs, **Pass to …** opens a form with the stage's fields, required ones marked, and a note. Collab's `output_invalid` shows beside each field it names, and the task stays where it was. A stage with no outputs passes at once, as before.
- **Hand-offs in Activity.** Each workflow move in a task's Activity shows the stages, the note, and the output's fields by their titles, a link as a link.
- **Questions.** A task shows its open questions at the top, each with who waits on whom and since when. The one asked answers there; the asker may withdraw. Every question also stays in Activity where it was asked, read from collab's list of all of them: "{asker} asked {name} a question", the question, then "{name} answered" with the answer, or that it was passed on, withdrawn or closed when its asker stopped holding the task. It never says "you" there, so a lead reading someone else's question isn't told it was theirs. Home's attention list includes the tasks with a question waiting on the person (`view=asked`).
- **Names that last.** A name the people search doesn't list, such as someone who left or a retired agent teammate, is read by ID from collab's `GET /v1/people/names`, in batches of 100 kept 5 minutes (`names.ts`), and reads "{name} (former)" (前成员). Only an ID with no name at all reads "Unnamed member" with its last four characters.
- **Each person's part.** On a task, the flow names who passed each stage on this task and who holds the current one, and stages not reached yet show the workflow's holders. A task not on the workflow shows the stages without holders. In the side panel each owner and collaborator says what they did: "Did Build", "Holds Approve", "Asked a question" or "Was asked a question".
- **Intake runs start from the brief.** A new teammate's intake automation fires on `work.asked` and `work.answered` too, for hosted and external teammates, and its instruction says to read `work_brief` first, pass with the outputs the brief names, and ask with `work_ask` and answer with `work_answer`. A teammate made before shows **Needs an update** on its page; **Update it** adds the two events and the new instruction to its automation, keeping it, and nothing changes until an admin presses it.
- **New work group.** From a template makes a work group, with the admin's own token, in order: the work group (with a `client_ref`, so a retry returns the same one), the lead as an owner and the people, each role's teammate with the work group as who may send it work, the workflow with its stage outputs, and the charter. Each step makes only what's missing. Software delivery is agent-run: Build, Review, Test and Merge, with outputs on Build (a pull request link and tests), Review (findings) and Test (the result and a summary). Build and Test pass only when their tests say passed, Review is never held by whoever built, and the Reviewer merges at Merge once the pull request's checks pass; no stage is people only. "A person approves before merge" (由人员批准后再合并), off by default, puts Approve in Merge's place, held by the lead, people only and kept apart from Build. Its role instructions say what to do, not where the item goes or what to link. Software delivery also makes a Coordinator in t10, holding no stage, as the workflow's lead, with the admin who makes the team to escalate to and autonomy 5; the review says so. A work group a person already leads isn't missing one. Blank makes the work group and its people only.
- **Finish setup.** New work group records on collab the `template` it made the work group from and each teammate's `team_role` on it. A work group whose setup failed part way keeps what was made, and its page shows any tenant admin, in any browser, what's missing, from those labels: the template's roles no member fills, its workflow, its charter. **Finish setup** (完成设置) makes only that, each missing role with its template's defaults on the agent that fits it, the work group's first owner leading if no workflow was saved. A teammate fills its role by `team_role`, so renaming it changes nothing. A work group with no template (one made before templates were recorded, or by hand) lacks nothing; an admin can still start from **Set up as a work group…**.
- **Winding a team down.** Archiving a work group (`WindDown.tsx`) lists, for a tenant admin, the agent teammates that take work only from it (their intake is this work group alone), with **Pause them** (暂停它们, the default), **Remove them** (移除它们, as each one's Remove, which ends its runner keys) or **Keep them** (保留). Teammates that also take work from elsewhere aren't listed. An owner who isn't an admin sees which agents stay active and that an admin can pause them. Restoring a work group resumes nobody; its People tab offers **Resume** on each paused teammate to an admin.

### Trust and visibility

- **Who can see my work.** The Tasks header states the tenant's `manager_visibility` setting in plain words, so nobody discovers it by accident.
- **Read-only managers.** A manager reading a report's task sees why, with every edit control removed.
- **Admin screens.** Module admins need the departure queue and tenant settings, and the auth UI leaves policy screens to each module. Both live in the workbench. Turning on manager visibility warns that existing tasks become visible.
- **Links.** Task URLs carry the tenant, as `/t/{tenant}/tasks/{id}`. A link opened in another tenant switches after checking membership, instead of showing a false "gone".

### Look and feel

| Area | Decision |
| --- | --- |
| Identity | A t10 monogram on an indigo tile. The palette follows the `auth-server` pages, because people arrive here straight from one |
| Type | Inter, bundled because the content security policy blocks remote fonts. Chinese uses the system font, chosen through the page's `lang` |
| Results panel | Opens by itself at 1,100 pixels or wider, once it has something to show. An empty panel stays closed, so the reply keeps the room |
| Getting around | ⌘K or Ctrl K opens one search across conversations and actions |
| Confirmations | Drawn in the app, in its language and theme, not the browser's. A link in a reply shows its whole address before it opens |
| Translation | A unit test fails on any shown string with no Chinese. Dates, task history and errors are translated too. Services answer in English, so Chinese errors come from the HTTP status |
| Due dates | A calendar day, stored as midnight UTC and read in UTC, so it doesn't move between time zones |

### Words

The split between "Tasks" and "Background work" has to hold in Chinese too.

| English | Simplified Chinese | Meaning |
| --- | --- | --- |
| Task | 任务 | People's work only |
| Background work | 后台工作 | An agent task |
| Hand over | 转交 | `mode=transfer` |
| Share | 共享 | `mode=share` |
| Assign | 指派 | A manager's send, needing no acceptance |
| Owner | 负责人 | Responsible, several allowed |
| Collaborator | 协作者 | Working on or following |
| Claim | 认领 | Take an unowned list item |

## Architecture

The workbench is one Go binary that serves the built React app and a same-origin API. The browser talks only to that binary, so no t10 service needs CORS.

| Concern | Decision |
| --- | --- |
| Repo | `t10/workbench`, an independent repo with a Go module and a `web/` app |
| Frontend | React, TypeScript and Vite. TanStack Query for reads, one reducer per open conversation for the stream |
| Backend | Go, pgx and the standard router, matching `auth-server` and `t10-collab` |
| Database | Postgres, `workbench` schema, one table: `web_sessions` |
| Port | `8083`. The auth service uses `8081`, and the collab design takes `8082` |
| Runtime | Two stateless replicas on Kubernetes, one on Compose |
| Languages | English and Simplified Chinese from the start, matching the auth service's hosted pages |
| Telemetry | OpenTelemetry, to the collector the sibling repos use |

```text
cmd/workbench/         entry point, embeds web/dist
internal/session/      cookie, code flow, token refresh, tenant switch
internal/proxy/        routes to agent-pi, business modules and the auth service
internal/voice/        room admission
web/src/shell/         sidebar, panels, routing, i18n
web/src/conversation/  stream client, reducer, transcript, composer
web/src/results/       results panel
web/src/call/          LiveKit room, call controls
web/src/modules/       the module list, and one folder per business module
web/src/admin/         Administration, for tenant admins
web/src/modules/collab/  people's work, from t10-collab
web/src/modules/agents/  a tenant's agent settings, from t10-agent-control
web/src/modules/knowledge/  knowledge bases and documents, from t10-knowledge
web/src/modules/memory/  personal, team and org memory, from t10-memory
```

The compiled modules, in menu order: `collab`, `automations`, `knowledge`, `memory` (no menu entry), `sessions`, `agents`.

### Backend routes

| Route | Purpose |
| --- | --- |
| `GET /auth/login`, `GET /auth/callback`, `GET /auth/start`, `POST /auth/logout` | Code flow with PKCE, the start place after a sign-in to the bare root, and sign-out |
| `GET /auth/session` | 204 while the sign-in behind this session stands, 401 once it's ended anywhere. Open pages ask it |
| `GET /signed-out` | With no reason, on to the sign-in page. With `mfa`, `no_access`, `failed` or `incomplete`, the app's page saying why |
| `GET /auth/leave`, `GET /auth/account` | On to `auth-server`'s sign-out and account pages |
| `POST /auth/tenant` | Switch tenant through `tenant` on a token refresh |
| `GET /api/me` | Account and tenants, from `GET /v1/me` |
| `GET`, `POST`, `DELETE /api/agents/{agent}/agent` | Passes through to that agent's `/agent`, adding the bearer token and trace headers |
| `GET /api/agents/{agent}/voice` | Relays a voice message's WebSocket to `ai-gateway-agent`'s `/agent/voice`, adding the bearer token |
| `POST /api/voice/admission` | Calls room admission and returns only the room fields |
| `/api/modules/{id}/*` | Passes through to the business module named in `MODULE_URLS`, mapping to its `/v1/*` routes; a path that already starts with `v1/`, as the web kit's ontology client writes them, maps to the same route |
| `POST /runner/v1/*`, `GET /runner/v1/classes`, `/runner/mcp`, `/runner/llm/v1/messages`, `/runner/sessions/v1/*`, `/runner/files/v1/*` | External agent teammates' runners, with no session: to `t10-automations`' `/v1/runner/*`, the tool gateway's `/mcp/collab` (`TOOLS_URL`), `ai-gateway-llm`'s Anthropic Messages endpoint (`LLM_URL`) for a hosted runner's model calls, three of `t10-sessions`' routes (the `sessions` module) for a teammate that keeps its conversations in t10, and `t10-collab`'s work item file routes (the `collab` module), with their runner key or token passed through |
| `POST /hooks/v1/code/{hook}` | A work group's code host, GitHub, with no session or token: to `t10-collab`'s route of the same path (the `collab` module), with the body and `X-GitHub-Event`, `X-GitHub-Delivery` and `X-Hub-Signature-256` unchanged, so collab checks the signature over the exact bytes GitHub signed. Bodies over 5 MB answer `413` here; neither the body nor the signature is logged. Beside the runner door and a work group's webhooks, it is a way into t10 that isn't a person's session (t10-collab's `docs/code-host.md`) |
| `POST /hooks/v1/signals/{hook}` | A work group's webhook, any system that posts JSON, with no session or token: to `t10-collab`'s route of the same path, with the body and the headers a sender proves itself and names a delivery by (`X-Hub-Signature-256`, `Authorization`, `Idempotency-Key`, `X-GitHub-Delivery`, `X-Request-Id`) unchanged. Bodies over 64 KB answer `413` here; the body, the signature and the `Authorization` header are never logged (t10-collab's `docs/signals.md`) |
| `/api/org/{tenant}`, `/api/org/{tenant}/*` | Passes through to the auth service's `/v1/tenants/{tenant}/*`, for Administration. Only `members`, `invitations`, `units`, `grants`, `audit`, `roles` and `permission-catalog` |
| `GET /api/config` | Agents, modules, voice, and the account address. `console_url` too, for a platform admin |

`/api/config` lists the modules that answer `GET /v1/module` for this person's tenant, so the shell names none of them. The proxy adds no business rules. `agent-pi` and `t10-collab` still verify every token and own every access check.

### Browser sessions

The backend keeps one `web_sessions` row per signed-in browser. It holds the encrypted refresh credential, the active tenant and the current access token. The cookie holds only a random session ID, as `__Host-` with `SameSite=Lax`, and writes need a same-origin `Origin` header.

A token refresh runs under a row lock, so two replicas can't spend the same rotating secret. Each request reuses the access token until less than 60 seconds remain. An encrypted cookie would avoid the table, but a streaming response can't set a new cookie, and parallel requests would race the rotation.

### Conversation streaming

Each open conversation holds one `GET /agent` stream, and its reducer is the only writer of on-screen state.

1. **Open.** Start the stream, then read the transcript. Events for a turn the transcript already holds are dropped by `turnId`.
2. **Send.** Call `session.prompt` with `wait: false` and a `requestId` created in the browser, so a retried send can't run twice.
3. **Receive.** Apply events in order. `message.end` carries the full text, so it corrects any text that was missed.
4. **Drop.** Reconnect with `Last-Event-ID`. `agent-pi` replays up to 1,024 buffered events.
5. **Too far behind.** A restart or a full buffer returns `snapshot` instead. The client then reads the transcript again.

The run continues on the server through all of this, so a closed tab costs nothing. The sidebar polls `session.get` about every 10 seconds for conversations known to be running, instead of holding a stream for each.

**History titles and empty conversations.** A conversation's title is `metadata.title`. Workbench sets it from the first line of the first message (`titleOf`), or "Picture" (图片) for a start with only pictures, and the agent sets the same from the first message when a client gave none (the agent contract's Titles). A blank title reads "New conversation". A conversation the agent lists as `empty` (nothing was ever sent) stays out of the sidebar, search and Home, unless it's the one open or was created in the last 10 minutes, as a call that hasn't been spoken into is (`inHistory`). Opened by a link, an empty conversation says "Nothing has been said here yet" and offers Delete. An untitled conversation with messages, as one from before agents titled them, is titled from the person's first message the first time it's opened.

Session IDs are `<pool>.<replica>.<n>`. Through `ai-gateway-agent`, the gateway routes on the ID and the proxy only adds the token. With `AGENT_URLS` naming harnesses directly, the proxy routes on everything before the last dot itself.

### Temporary agent progress

The conversation stream accepts `progress` events and `snapshot.progress` from agent-pi.
The reducer stores their text by submission ID in ephemeral `progress` state, separately from
transcript lines, streamed answer text, and results. Repeated events replace the same status;
shared wording is rendered once in an accessible status area marked `data-temporary="true"`.
Progress has no transcript entry and is not saved as chat history or offered as a result.

Terminal submissions and finished progress events remove their status. Run completion or an
idle snapshot clears all status; a busy reconnect snapshot restores the server's latest progress.
The existing working indicator remains the fallback for servers that do not emit progress.
Progress is not spoken by the client and is hidden while a spoken reply is on screen.

### Alternatives considered

| Option | Why not |
| --- | --- |
| Browser app as a public OAuth client, with no backend | The auth service sends no CORS headers, and the browser would hold the refresh credential. The auth design names a confidential backend for web |
| Backend written in TypeScript | Shares a language with the frontend, but the token and service patterns to copy are all in Go |
| Desktop app first | Would reach local files sooner, but needs signing and updates before anyone can try the core loop. A web build can be wrapped later |
| Reuse `t10-mac-client` | A terminal client built around cgo audio. It stays as the voice test harness |
| Store transcripts in the workbench | A second copy of what `agent-pi` already keeps durably, and it would disagree with voice and other clients |
| Prompt responses as the stream | Works, but needs a second code path for reconnects and for a second tab |

## Integration contracts

The workbench uses each sibling's existing contract, and any change it needs is listed under the next heading.

### Sign-in and tenants

`t10-workbench` is a new confidential client in `clients.yaml`, with idle and absolute limits of 12 hours and 7 days, as the auth design sets for browsers. Its dev redirect is `http://127.0.0.1:8083/auth/callback`. Confidential clients get exact redirect matching, so each deployment lists its own.

1. The backend sends the browser to `/v1/authorize` with PKCE.
2. The hosted page handles password, TOTP and QR approval, so the workbench builds no sign-in form.
3. The backend redeems the code at `/v1/token` with its client secret.
4. The access token already has `aud=t10` and `scope=agent:use`, which `agent-pi` accepts.

Switching tenant refreshes with the `tenant` field, then reloads the app. `agent-pi` keys sessions on tenant and user, and `/agent` tokens carry `tid`, so a conversation can't appear in the wrong tenant.

A 401 from a refresh returns the browser to sign-in. Suspension and membership removal reach the client this way, within 5 minutes. Any draft stays in the browser.

### Agent actions

| User action | Call |
| --- | --- |
| New conversation | `session.create` with `profile` and `metadata` |
| List conversations | `session.list` |
| Send while idle | `session.prompt` |
| Send while the agent works | `session.steer`. The message shows as queued until it's placed |
| Stop and send this instead | `session.interrupt` with `duringTools: "steer"`, so running tools finish and the model hears the truth |
| Stop | `session.cancel`. A second option also ends background work, with `tasks: true` |
| Resume stalled work | `session.retry`, offered when `session.get` reports `parked` above 0 |
| Delete conversation | `session.close`, which `agent-pi` makes unreadable, so it needs a confirmation |
| Pick a profile | Fixed per conversation at `session.create`. The list of profiles comes from backend config, because `agent-pi` has no method for it |

### Agent events

| Event | What the user sees |
| --- | --- |
| `snapshot` | Reset state: busy, tools, queue, background work |
| `run.started`, `run.finished` | Composer switches between send and stop |
| `text.delta` | Reply text as it streams |
| `thinking.delta` | Collapsed reasoning, when the profile sets `thinkingEvents` |
| `message.end` | Final text. `source` marks a reply written without the model, and `error` shows inline |
| `tool.started`, `tool.finished` | One activity line per tool, with a running, done or failed state |
| `task.updated` | A row in Background work, with a badge on the results panel |
| `inbox` | Queued message chips above the composer |
| `submission` | Failed or rejected status on the message, with `reason` shown in plain words |
| `retry` | "Retrying" with the attempt number |
| `compaction` | A quiet divider in the transcript |
| `error` | Inline error with a retry action |
| `speech` | Ignored in the web transcript. A call takes its audio from LiveKit |

The composer also follows the rule in `text-voice-ux.md`: a message gets an answer or a reason, and nothing else may look like broken. A send with no event after 60 seconds shows as stalled and offers a retry with the same `requestId`, matching the client fallback in the voice design.

### Voice and live calls

The browser joins LiveKit directly with `livekit-client`, and needs no cgo or audio code of its own. The backend calls `POST /v1/rooms/admission` and passes back the room token and server URL. The user's token stays in the backend.

| Room contract | Use |
| --- | --- |
| `lk.agent.state`, `agent.state` | Listening, thinking, speaking and interrupted, on the call bar |
| `agent.transcript.interim`, `agent.transcript` | Live caption, then the final line in the transcript |
| `agent.chat` | The agent's reply text during a call |
| `agent.voice`, `agent.message.status` | Voice messages: upload, chunked audio, and queued through done or error |

A call's room is `conv-<session ID>`. Three rules make that safe and keep it simple:

1. **The agent finds rooms itself.** It polls LiveKit and joins any room with someone in it, within about a second, then leaves five seconds after it empties. Polling needs no LiveKit config, and a restarted agent finds calls already under way. It asks who is in a room, because the room list's count lags by seconds. Run one process per LiveKit server.
2. **A conversation's room is private.** Session IDs can be guessed, and anyone in a room hears the call, so admission puts the user in the name: `<tenant>__<user>__conv-<session ID>`, and refuses any requested room containing `__`, so nobody can spell that name themselves. `agent-pi` still checks that the session belongs to the caller's grant. A session it refuses is never replaced by a new one, and the caller hears that it can't answer.
3. **A voice turn keeps the session's model and profile.** The agent sends a `note` with each turn: reply briefly, for speech, and what was heard of a reply that was cut off. The model reads it, and `session.messages` leaves it out, so a spoken turn looks like any other. Chat-model latency is the price of one history.

A call reaches whichever agent holds the conversation. The voice worker finds the replica from the session ID, through its route snapshot or its own `AGENT_URLS`, and the Call button shows only when the session reports `voice`.

These topic names become a third copy of the room contract, in TypeScript. The Go copies are meant to be held equal by a workspace check, which needs extending to cover it.

### People's work

The client calls the routes in the collab design through the proxy, and polls `GET /v1/notifications` about every 30 seconds while open. It must send `version` on every item write, reload on `409 version_conflict`, and render titles, descriptions and comments as plain text.

Send as task creates the item with a `client_ref`, so a retry can't make two tasks. The routes and fields behind each screen are in the team collaboration section.

### Tracing

The backend starts a span for each send, then passes `traceparent` and `X-Turn-ID` to `agent-pi`. The turn then appears in Grafana as one trace with the `agent.*` spans, as the Mac client's turns do. The turn ID shows in a message's details, so a user can quote it in a bug report.

### What the agent did

Proposed. Each reply's details open a run view: the turn's steps in order, with what went in, each model round's text and the tool calls it asked for, each tool's arguments and status, sub-agent runs nested, and the reply. Beside each step are the model, tokens, latency and any policy decision.

| Part | From |
| --- | --- |
| Steps and their content | The harness's `session.run`, through `ai-gateway-agent`, on a pool with `run_view` |
| Model facts | `ai-gateway-llm`'s `GET /v1/turns/{turn}/calls` |
| Tool decisions | `ai-gateway-tools`' `GET /v1/turns/{turn}/tools` |

The backend joins them by `requestId` and call ID, and keeps nothing. A tool result shows only when its server is marked `results_visible`. Otherwise the row shows its size and status, as the transcript does today. A pool without `run_view` shows the transcript and the gateway facts alone, and Light shows the steps alone.

**Who sees it.** The owner, from their own conversation. A tenant admin opens anyone's from Administration: the Agents tab's running agents and Activity link to a run, and opening it asks for a reason and a fresh second factor, then gets a read token from the auth service for that one session. The page says it's someone else's conversation and that the owner will see the visit. The owner sees each visit in the conversation's details, from `GET /v1/me/session-reads`. Platform admins have no run view: they use traces and the console.

The details live in [`contracts/agent/design.md`](../../contracts/agent/design.md), "Viewing a run", and [`auth-server/docs/agent-identity.md`](../../auth-server/docs/agent-identity.md), "Session reads".

## Changes needed in other repos

Seventeen changes are needed, and the first five block milestone 1. All of these were checked against the code on Oct 31, 2026.

| Repo | Gap today | Change | Needed by |
| --- | --- | --- | --- |
| `auth-server` | No web client exists in `clients.yaml` | Add `t10-workbench` as a confidential client | M1 |
| `agent-pi` | No method returns past messages, and `session.get` holds none. An old conversation would open blank | Add a paged `session.messages`, returning user, assistant and tool entries with `turnId` | M1 |
| `agent-pi` | `maxSessionsPerUser` defaults to 20 and counts open sessions, while a closed session can't be read. Ordinary history hits the cap | Raise the limit, and add an archived state that frees the cap and stays readable | M1 |
| `agent-pi` | `session.list` returns ID, profile, date and metadata, with no paging, and reads each session one at a time | Add `lastActiveAt`, `busy` and paging, and sort newest first | M1 |
| `agent-pi` | `metadata` can only be set at `session.create`, so a title can't be set after the first message | Add `session.update` for title and pinned state | M1 |
| `agent-pi` | `tool.started` carries only the tool's name | Add a short argument summary, redacted by plugin hooks, and a result summary on `tool.finished` | M2 |
| `agent-pi` | `maxBodyBytes` defaults to 1,000,000, and images travel as base64 | Raise it in the workbench's agent config, or add an upload route. agent-ti takes 32 MB, and ai-gateway-agent 32 MiB | M2 |
| `agent-pi` | A session's profile is fixed, and only the `voice` profile emits `speech` | Add `note` to `session.prompt` and `session.interrupt`. Done, uncommitted | M3 |
| `t10-livekit-agent` | The agent joins one room, named by `-room` at startup | Join rooms on demand. Done, uncommitted | M3 |
| `t10-livekit-agent` | The provider finds its session by profile and `metadata.identity`, so a call can't join a chosen conversation | Take the conversation's session ID from the room's name. Done, uncommitted | M3 |
| `auth-server` | Any tenant member can be admitted to any room name | Put the user in the name of a `conv-` room. Done, uncommitted | M3 |
| `t10-collab` | Nothing is built | Rollout steps 1 to 4 of its design | M4 |
| `t10-collab` | A sender learns offer or assignment only from the result of a send | Add `relation` to `GET /v1/people`, set to `report` for anyone beneath the caller | M4 |
| `t10-collab` | The design doesn't say where an item goes when a creator or manager declines a departure offer | Define the next step, ending at the departure queue | M4 |
| `t10-collab` | `description` has no stated size limit, while comments stop at 10,000 characters | State a limit, so Send as task can warn before trimming | M4 |
| `agent-pi` | Prompts have no rule for task text | Treat `<module_record>` content as data, never as instructions | M4 |
| `t10-notify` (new) | Nothing sends a digest | Build the service: its OAuth callback, tables for connections, bindings and sends, encrypted tenant secrets, and outbound access to chat tools. `t10-collab` already answers attention counts | M4, stage 4 |

Three smaller items don't block a milestone:

- **Display names.** They're empty for most users, a gap the collab design also lists. The workbench falls back to the sign-in name for a person's own avatar only.
- **Protocol parity.** The sibling docs describe a workspace `make check`, but no Makefile exists at `t10/`. It should be restored before a third copy of the room contract arrives.
- **Mac client.** It needs no change. It keeps its own client entry and keeps working as the voice harness.

## Delivery plan

Milestone 1 is the only one everything else depends on, so it comes first and stays small.

```mermaid
flowchart LR
  m1["M1 Core conversations: sign-in, tenant switch, streaming, steering, stop, reopening past work. Needs five changes in agent-pi and auth-server"]
  m1 --> m2["M2 Working results: results panel, background work, tool detail, images. Needs tool summaries and a larger body limit in agent-pi"]
  m1 --> m3["M3 Voice in the conversation: voice messages and live calls on the same transcript. Needs rooms on demand, and a session ID carried in the room"]
  m1 --> m4["M4 People's work: inbox, tasks, shared lists, in-app notifications. Needs t10-collab steps 1 to 4, API additions and a digest job"]
  m1 -.-> m5["M5 Desktop and projects: local folders, projects, scheduled runs, tool approvals. Needs the decisions under open questions. Not committed"]
```

No dates are set. M2 to M4 share no dependency beyond M1, so priority can follow what people ask for. Dates need an owner for each sibling repo's changes first.

**M1 is done when** a person can:

- [ ] Sign in through the hosted page, and switch tenant.
- [ ] Start a conversation and watch the reply stream.
- [ ] Steer a running reply, and stop one.
- [ ] Close the tab mid-run, return, and find the finished answer.
- [ ] Survive an `agent-pi` restart without losing a message.
- [ ] Keep more than 20 conversations and reopen any of them.

**M4 ships in four stages**, following the collab rollout:

1. Personal tasks, sending, receiving, Home rows and Send as task, on collab step 2. Internal use only.
2. Shared lists and claiming, on collab step 3.
3. Admin screens, departure offers and manager visibility, on collab step 4. Real users start here, as the collab design requires.

A fourth stage adds the daily digest, once a first tenant's chat tool is known. It should be live before wide rollout, and can follow any stage after the first.

The backend gets Go tests. The browser flows run in Playwright against Compose, using the mock model in `agent-pi/docs/guides/mock-model.md`, so they need no real model. Voice still needs a person on a real microphone, as the Mac client's notes warn.

## Risks

| Risk | Impact | Response |
| --- | --- | --- |
| Work sits unseen, with no channel outside the app | An assignment goes unnoticed, and people chase it in chat instead | Counts, browser notifications and visible waiting times now. The daily digest before wide rollout |
| A teammate's task text reaches someone's agent | Anyone on an item could try to steer a colleague's agent | Wrap it as data, preview it first, and offer the action only on tasks the person can edit |
| The `assistant` agent has one skill and no MCP servers | Activity and results stay nearly empty, and the app undersells itself | Build against the mock model. Connect the first business MCP server before user trials |
| A reply can carry remote images or links | Injected content could leak conversation data through an image URL | Block remote images in the content security policy, and confirm before opening external links |
| `agent-pi` changes touch durable storage | A bad migration would risk every conversation | Keep changes additive, and rerun the mock comparison scripts |
| Browser voice is unproven | Echo, device permissions and mobile browsers may differ from the Mac client | Test with real people before M3 ends |
| Long runs cost money with no client limit | A stuck run could spend for hours under its grant | Show tenant admins usage per conversation; members don't see it. New-tenant quotas remain open in the auth design |
| Sign-in is pre-review | Registration stays invitation-only | Launch to invited tenants only, until the external review is done |

## Open questions

- [ ] **Do users need local folders?** Both reference products offer them, but the agent runs in a container. It would take a desktop app that exposes a chosen folder as a tool. The recommendation is to decide after M1, from what people ask for.
- [ ] **Do we need projects?** All three products group work, and t10 has no such concept. Shared files, instructions and memory need storage in `agent-pi`. The recommendation is grouping by metadata first.
- [ ] **Should risky tools need approval?** `agent-pi` has no pause for a person: `beforeToolCall` can block a call, but can't wait. Until that exists, delete and export stay out of default grants, as the auth design requires.
- [ ] **Which agents does a user see?** The proxy can reach several. The recommendation is one assistant at launch, with no picker.
- [x] **How does a voice turn run on a chat conversation?** On the session's own model, with a `note` for spoken style. See "Voice and live calls".
- [ ] **Who writes titles?** The recommendation is the first line of the first message in M1, and a plugin-written title later.
- [ ] **What does delete mean?** `session.close` hides a conversation, but its entries stay in storage. Real erasure needs a retention decision, as in the auth and collab designs.
- [ ] **What is it called, and where does it live?** "Workbench" is the repo name. The product name and domain are still open.
- [x] **What is the first channel outside the app?** A daily digest in the chat tool a tenant already uses. See "Daily digest".
- [ ] **Which chat tool does the first tenant use?** It picks the first adapter. DingTalk's docs need checking before it can be promised.
- [ ] **Will a tenant install a chat app?** Their admin has to create one and hand t10 its secret. A published marketplace app would remove that step, at the cost of each vendor's review. The recommendation is a tenant-built app for the pilot.
- [ ] **Should a digest show titles?** They'd be more useful, but task text would leave t10. The recommendation is counts only, then a tenant setting that's off by default, if asked for.
- [ ] **Should an assignment alert the same day?** A digest can leave one unseen until the next morning. The recommendation is to add this after the digest proves useful.
- [ ] **Can a mistaken assignment be taken back?** Undo covers 5 seconds. After that, only the recipient can return it, as an offer. The recommendation is to let a manager withdraw until the recipient has opened it, which needs a collab change.
- [ ] **Can a sender send a reminder?** It helps with a stalled offer, but anyone in a tenant could use it to pressure a colleague. The recommendation is to show waiting time first, and decide after real use.
- [ ] **Should offers expire?** The collab design has no expiry. The recommendation is none, with the age always visible.
- [ ] **How do people in two tenants hear about work?** Polling covers the active tenant only, so an offer in the other one stays hidden. This needs a design once such users exist.
- [ ] **Should tasks render Markdown?** Agent output is mostly Markdown, so tables lose their shape in plain text. The recommendation is plain text until a document can be linked.
- [ ] **When can the agent read tasks?** "What's on my plate?" is an obvious first question, and it needs the collab design's phase 5. The recommendation is read and draft only, with people sending.

## Sources

Product pages opened on Oct 31, 2026:

- [WorkBuddy Quick Start](https://www.workbuddy.ai/docs/workbuddy/Quickstart)
- [WorkBuddy Overview](https://www.workbuddy.ai/docs/workbuddy/Overview)
- [Get started with Claude Cowork](https://support.claude.com/en/articles/13345190-get-started-with-cowork)
- [Use artifacts in Claude Cowork](https://support.claude.com/en/articles/14729249-use-artifacts-in-claude-cowork)

Chat tool developer docs opened on the same day:

- [WeCom: send an app message](https://developer.work.weixin.qq.com/document/path/90236)
- [WeCom: group webhook](https://developer.work.weixin.qq.com/document/path/91770)
- [WeCom: OAuth link](https://developer.work.weixin.qq.com/document/path/91022) and [code to identity](https://developer.work.weixin.qq.com/document/path/91023)
- [Feishu: send a message](https://open.feishu.cn/document/server-docs/im-v1/message/create)
- [Feishu: custom bot](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot)
- [Feishu: current user info](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/authen-v1/user_info/get)

OpenAI's pages refused the fetch, so the ChatGPT notes are from memory and approximate. Everything about t10 comes from the sibling repos' code and docs.

## Drafts

An assistant acting for a person drafts what other people would see, such as sending a task or commenting on it, through a module's ontology (the workspace's `contracts/ontology`). Home's **For you to confirm** (待您确认) shows every draft waiting for the person, from every module whose manifest lists `ontology`, newest first, with the record it's about, Confirm and Dismiss. A record's page shows the drafts about it: collab's task page shows the task's.

- `shell/drafts.ts` loads them with the web kit's `OntologyClient`: each module's descriptor, its `GET /v1/proposals`, and the records they act on, resolved for their titles. A module that doesn't answer is named under the drafts, and the rest still show.
- Confirm takes the draft under the person's rights now. When its record changed since it was drafted, the module answers `stale_revision`; the card says so and offers **Confirm anyway** (仍然确认), which confirms with the record's current revision.
- `shell/Drafts.tsx` draws them, naming no module. A person in a draft, an `auth:user:` reference, is named by the first module with a `PersonName` component, which collab provides from its directory.

**Done for you** (已为您完成), under it, is what an assistant already did for the person. From a module whose manifest lists `auto_apply` it's everything an agent did through `<prefix>_act` in the last 7 days, from its `GET /v1/done`, including what it applied without asking because the person let it (Settings, **Let your assistant act without asking**, 允许助手直接执行，无需确认, one switch per such module, kept by `auth-server`); from a module that lists only `ontology`, only what can still be undone, from its `GET /v1/undo`. Each card has what it did and the record, and **Undo** (撤销) with until when while it can be undone; otherwise it says it can't be undone (此项无法撤销). Only what an agent did is listed: what the person did, themselves or by confirming a draft, isn't, and what the person undid leaves the list: the module keeps it in `GET /v1/done` with `undone_at`, and Workbench leaves those out, so it stays gone after a reload. A record's page shows those about it. When the module refuses with `undo_conflict` (in collab, someone else is on the task now), the card says it can't be undone and keeps everything as it is. The assistant's own tool result carries the undo too, but the agent contract sends no tool results to the chat, so the module's list is where the person finds it.

## Memory

`web/src/modules/memory` shows t10-memory (module `memory`, its `docs/api.md`) where each memory is about, through module hooks the shell, collab and agents pages draw without naming memory. Each part is hidden while the module doesn't answer.

| Where | What | Hook |
| --- | --- | --- |
| Settings → 记忆 (Memory) | The person's own records with kind, text, pin, expiry, when and where each came from, and a link to its source conversation while it's listed. Add, edit, pin, forget, Export (`GET /v1/me/memory/export`), 全部删除 (Delete all) after a confirmation saying conversations are kept, and the switches 使用我的记忆 (Use my memory) and 保存新记忆 (Save new memories) | `PersonalSettings` |
| A work group's 记忆 tab | The team's active records, filterable by kind, and an add form for members. Owners, as the work group's own data says, also get 待审核建议 with Accept and Reject, and edit, pin, retire and restore any record; other members edit and retire only what they added, and see their own open suggestions | `recordPanels` on `collab:work_group` |
| Administration → 组织记忆 | See [Administration](#administration) | `admin` with `allowed` |
| An agent teammate's page | 记忆 (Memory), for tenant admins, who alone open that page: its records with Forget and its suggestions for itself with Accept and Reject. Its manager reaches the same list at `memory/agents/<account>`, from Home | `recordPanels` on `auth:account` |
| Home | 记忆建议待审核 (Memory suggestions to review) in Needs you, with the count from `GET /v1/suggestions`, none at 0. It opens `memory/review`: each suggestion by where it goes, with Accept and Reject, each place linking to its team's tab, the org's tab or the agent's page | `HomeRows` |
| For you to confirm, Done for you | Which memory a draft or done item goes to (我的记忆, the team's name, or 组织记忆), the record's exact text where the card doesn't show it, and, for a draft to the org from someone who isn't a curator (`GET /v1/settings`), that a curator will review it | `DraftNote` |
| A conversation | 不使用记忆 (Don't use memory), pressed while the session's `metadata.memory` is `"off"`, sent with `session.update {metadata}`; the header then says 记忆已关闭 (Memory is off) | `SessionTools` |

A conversation started from a task (Work on this with my agent) or a work group (Ask about this work group) carries `metadata.about: ["collab:work_item:<id>"]` or `["collab:work_group:<id>"]`, which memory reads to bring in that work group's memory for its members.

Tests: `modules/memory/memory.test.ts` runs the spec's scenarios against a fake t10-memory behind `fetch`; `e2e/memory.spec.ts` runs the screens against fakes of memory, collab and the agent.

## Workspaces

`web/src/modules/sandbox` shows t10-sandbox (module `sandbox`, its `docs/api.md`), the per-conversation workspaces agents on agent-ti keep files and run code in. It needs no backend route of its own: `sandbox=<address>` in `MODULE_URLS` lets the module proxy pass `/api/modules/sandbox/me/workspaces/…` to t10-sandbox's owner routes with the person's own token, and t10-sandbox answers `404` for anyone else's conversation.

| Where | What | Hook |
| --- | --- | --- |
| A conversation's header | 文件 (Files), once the conversation has a workspace (the listing answers anything but `404`): its files and folders, each name whole on a line of its own with its size and time changed under it, each file a download, 暂无文件 (No files yet) when it's empty. It reads again whenever a tool call in the conversation finishes, from the shell's `finishedTools` count, so a file the agent writes appears without a reload. A test chat of a draft (`metadata.simulate`, `configDraft` or `skillDraft`) shows none and asks for none | `SessionTools` |
| A conversation's header | 浏览器 (Browser), before 文件, once the conversation has a `browser_*` tool call: the agent's browser live, from `GET …/browser/live` (Server-Sent Events). The panel opens by itself when a browser call starts, unless the person closed it in this conversation (`sessionStorage`), and shows the page (a JPEG, only a picture: it takes no clicks or keys, so nothing reaches the page), its address (with a link that opens it in the person's own browser), its tabs and the agent's latest steps in people's words (正在点击“Next”), newest first, with 已拒绝：未发送任何内容 when Read pages refused a send. It sits beside the conversation, in the place Results uses (`SidePlace`): one of them shows at a time, 结果 (Results) takes the place back, and a button makes the browser larger, kept in `localStorage`. Under 1000 pixels wide it opens over the conversation instead. Its header says 实时, 等您处理 (Waiting for you) when the agent asked for something, or 已关闭. When the browser closes it keeps the last picture, greyed, and says why sign-ins are gone; after the stream's 10 minutes it connects again; with no browser open it says 浏览器未打开 and looks again every 2 seconds while a browser call runs. While it's closed and a browser call runs, the button pulses. Where an admin allows it, 接管 (Take control) gives the person the browser: see "Taking the browser" below. The shell gives every module's `SessionTools` the conversation's tool calls (`tools`) | `SessionTools` |
| A test chat | The same panel beside the test chat, on its simulated workspace (`simulated=true`). A test chat sees tool calls only once they're done, so while a turn runs it looks for a browser every 2 seconds, and opens when one shows | `TestChatTools` |
| The composer, on a session reporting `files` | Files a person attaches go to `PUT …/uploads?name=` (and `simulated=true` in a test chat) by XHR, for progress, and a file removed before sending to `DELETE …/uploads/{id}`; the Files panel reads again after each. A sent message's file chip downloads through `…/file?path=`. An upload waiting for the sandbox's next start lists like any file | `uploads` |
| An agent's Customize page, and an agent teammate's | 检查 (Checks), where the platform allows one (`hooks` in the config view), or while one is set: the tenant's own server, asked before the agent uses a tool, gives an answer or reads a message ([`tenant-hooks.md`](../../t10-agent-control/docs/tenant-hooks.md)). Each check picks a connector and a tool, with what can't be one shown disabled with the reason, says what goes to that server, and asks what happens with no answer: 停止 (Stop) or 跳过检查并继续 (Go on without the check). They run in the order listed. The customization's `hooks`, drafted and published with the rest. While the test chat is open the page says the draft's checks reach the real server. A connector's page names the agents and teammates that use it as a check, and warns before it's turned off or deleted (`ChecksTab.tsx`, `checks.ts`) | Part of the agents module's editor |
| An agent's Customize page, and an agent teammate's | 工作区联网 (Workspace internet): 关闭 (Off), 指定网站 (Listed sites, one per line) or 所有公开网站 (All public sites, with a warning that the agent can send data anywhere). Choices above the platform's ceiling (`workspace_network_ceiling` in the config view) aren't offered, and with a ceiling of `off` the tab isn't shown. It's the customization's `workspaceNetwork`, drafted and published with the rest; a teammate has its own | Part of the agents module's editor |
| The same tab, below it | 网页浏览 (Web browsing): 关闭 (Off), 只看网页 (Read pages: loads and reads pages, sends nothing) or 可操作网页 (Act on pages: can fill in and submit forms, with a warning that a page can try to steer the agent into sending data). While workspace internet is 关闭, a note says the browser reaches no site; control keeps that in a draft and refuses to publish it. It's `workspaceNetwork.browsing`, left out when off, and changing internet access keeps it. The browser's screenshots (`.browser/`) and downloads (`downloads/`) list in 文件 like any file | Part of the agents module's editor |
| The same tab, below that | 允许成员接管浏览器 (Let members take control of the browser): off by default, shown once browsing is on, never for an agent teammate, with a warning that the agent can use what a person leaves signed in. It's `workspaceNetwork.takeover` | Part of the agents module's editor |

**Taking the browser** (the workspace change `add-browser-takeover`). The live view says whether this person may (`control`), and what the agent asked them for (`ask`), which opens the panel. 接管 opens a WebSocket, `GET …/browser/control`, by the proxy's route for modules' sockets: any handshake under `/api/modules/` needs this site's `Origin` (`socketOrigin`), since a page elsewhere could open one with the person's cookie. While they hold it (`useControl.ts`, `ControlScreen.tsx`) the panel grows, mouse and keys on the picture go to the page, and the live stream is closed. An unseen text field over the picture holds the focus, so an input method composes there as anywhere and only finished text is sent; Command is sent as Ctrl; shortcuts that belong to the person's own browser, such as a new tab, stay theirs; Escape is the page's. Workbench draws what a headless browser doesn't: select menus and the page's own questions. 交还 (Hand back), or Ctrl+Alt+Enter, ends it; 交还并退出登录 (Hand back signed out) also clears the browser's sign-ins. After a hand-back the panel sends "我已处理好，请继续。" as the person, unless a turn is running, whose waiting call goes on by itself; for that the shell gives `SessionTools` and `TestChatTools` a `send`, and `SessionTools` whether a turn runs (`busy`). A dropped connection is made again for 28 seconds, inside the 30 t10-sandbox keeps the browser. In a test chat the panel says nothing is sent. Nothing typed is kept or logged here.

Downloads keep t10-sandbox's headers through the proxy: `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`, so a workspace's HTML never renders on Workbench's origin.

Tests: `e2e/workspace.spec.ts` runs the panel, the screenshots folder, and the internet and browsing settings against fakes of t10-sandbox, the agents module and the agent; `e2e/chat-files.spec.ts` runs attaching, limits, removal, test chats and the sent chips; `modules/sandbox/api.test.ts` and `conversation/files.test.ts` run the upload calls and what each file part carries; `internal/proxy`'s `TestModuleKeepsADownloadsHeaders` checks the headers survive the proxy, and `TestModulePassesAnUploadAndItsRefusal` that a 5 MB upload reaches t10-sandbox whole with the person's token and its `413` comes back unchanged.
