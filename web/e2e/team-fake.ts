import type { Page, Route } from "@playwright/test";

/**
 * A fake of the routes a team's screens call, behind /api, kept in memory: t10-collab's work groups, workflows with stage outputs,
 * charters, items, hand-offs and questions, and stages' gates; t10-agent-control's teammates; t10-automations' intake automations; auth-server's
 * agent accounts. It applies collab's shape checks on a workflow and on a pass, so a screen that sends what collab would refuse
 * fails here too. `failNext` makes one route fail once, for a team made part way. Code host hooks and the moves their deliveries
 * make (`codeMove`) stand in for collab's code host events. Signals (kinds, triggers, webhooks and what waits) follow collab's
 * docs/signals.md: `report` takes one as collab's work_report would, by the first trigger that matches.
 */

type Output = { type: string; title?: string; enum?: unknown[] };
type Outputs = { properties: Record<string, Output>; order: string[]; required: string[] };
type Condition = { field: string; in: unknown[] };
type Way = { stage: string; when?: string; if?: Condition };
type Stage = {
	id: string;
	name: string;
	holders: string[];
	holder?: string;
	on_changes?: string;
	guide?: string;
	skip_when?: string;
	outputs?: Outputs;
	next?: Way[];
	people_only?: boolean;
	not_held_by?: string[];
	approvals?: number;
	pass_if?: Condition[];
	skip_by?: string;
	code_events?: string[];
	environment?: string;
};
type CodeHook = { id: string; work_group_id: string; provider: "github"; name: string; path: string; created_by: string; created_at: string; deliveries: { id: string; event: string; pull_url?: string; outcome: string; items: string[]; at: string }[] };
type SignalKind = { name: string; work_group_id: string; title: string; report_when: string; fields: { properties?: Record<string, Output>; required?: string[]; order?: string[] }; key_fields: string[]; open_to_org: boolean };
type TriggerCondition = { field: string; op: string; value: unknown };
type Trigger = { id: string; work_group_id: string; position: number; name: string; source_kind: string; source: string; match: TriggerCondition[]; title: string; stage: string; priority: string; mode: string; per_day: number; state: string };
type SignalHook = { id: string; work_group_id: string; name: string; shape: string; key_path?: string; path: string; created_at: string };
type Signal = { id: string; work_group_id: string; kind: string; source: string; source_id: string; summary: string; fields: Record<string, unknown>; depth: number; cause_item?: string; state: string; reason?: string; trigger_id?: string; item_id?: string; settled_by?: string; created_at: string; count: number; latest_at: string };
type Workflow = { work_group_id: string; version: number; stages: Stage[]; rounds: number; lead: string; lead_kind?: "person" | "agent"; escalate_to?: string; autonomy?: number; auto_start: boolean; updated_by: string; updated_at: string };
type List = { id: string; name: string; ref?: string; template?: string; archived_at?: string | null; created_by: string; members: { user_id: string; role: string; source: string; holds?: boolean; team_role?: string }[]; workflow?: Workflow; charter?: { text: string; by: string; at: string } };
type Item = { id: string; title: string; work_group_id?: string; owners: string[]; collaborators: string[]; stage?: string; rounds: number; status: string; version: number; links: { id: string; url: string; title: string; kind: string; added_by: string; created_at: string }[] };
type Handoff = { id: string; item: string; from_stage?: string; to_stage?: string; result: string; round: number; by: string; to?: string; note: string; output: Record<string, unknown>; at: string; approvers?: string[]; source?: string };
type Question = { id: string; item_id: string; asker: string; to: string; first_to: string; question: string; answer?: string; answered_by?: string; state: string; asked_at: string; answered_at?: string };
type Teammate = { id: string; account: string; agent: string; title: string; state: string; bundle_major: number; created_by: string; created_at: string; updated_at: string; version: number };
type Automation = { id: string; name: string; agent: string; instruction: string; state: string; trigger: string; event_kinds: string[]; principal: string; notify_user?: string; runs_per_day: number; target?: string };

const now = () => new Date().toISOString();
let seq = 0;
const id = (prefix: string) => `${prefix}_${(++seq).toString(36)}${Date.now().toString(36)}`;

export class World {
	/** What agents used of each item's budget on a workflow an agent leads, as collab counts it. */
	autonomyUsed: Record<string, number> = {};
	me = "usr_a";
	role: "admin" | "member" = "admin";
	people: { user_id: string; display_name: string; agent?: boolean }[] = [
		{ user_id: "usr_a", display_name: "Ada" },
		{ user_id: "usr_lead", display_name: "Lena" },
		{ user_id: "usr_p", display_name: "Pat" },
	];
	lists: List[] = [];
	items: Item[] = [];
	events: { id: string; item_id: string; actor_user_id: string; kind: string; detail: Record<string, unknown>; at: string }[] = [];
	handoffs: Handoff[] = [];
	/** Code host hooks, by work group; `codeHooksOff` answers 503 code_hooks_off, as collab without CODE_HOOK_KEY. */
	hooks: CodeHook[] = [];
	codeHooksOff = false;
	/** Signals: each work group's kinds, triggers in order, webhooks, and every signal with what became of it. */
	kinds: SignalKind[] = [];
	triggers: Trigger[] = [];
	signalHooks: SignalHook[] = [];
	signals: Signal[] = [];
	questions: Question[] = [];
	teammates: Teammate[] = [];
	automations: Automation[] = [];
	intake: Record<string, { user_id: string; everyone: boolean; units: string[]; work_groups: string[] }> = {};
	/** Runners connected now, by automation ID. */
	runners: Record<string, number> = {};
	/** Agents woken about an item that haven't acted since, by item ID, as collab's single read says. */
	working: Record<string, { user_id: string; since: string }[]> = {};
	/**
	 * Collab's marks, by item ID: agents whose run ended with them still holding the item, how (state, reason,
	 * stopped_by), and whom the mark names (notified). Any event clears them.
	 */
	stalled: Record<string, { user_id: string; since: string; firing: string; notified: string; state?: string; reason?: string; stopped_by?: string }[]> = {};
	/** t10-automations' runs on records, as an admin reads them by ref. */
	runs: { id: string; ref: string; principal: string; state: string; scheduled_for: string; finished_at: string | null; problem?: string; stopped_by?: string; automation_name: string }[] = [];
	/** Runner keys made, by automation ID. */
	runnerKeys: Record<string, string> = {};
	agents = [
		{ name: "assistant", title: "Assistant", enabled: true, teammates: true },
		{ name: "coder", title: "Coder", enabled: true, teammates: true, external: true },
	];
	/** t10-sandbox's environment classes, and each item's environments, as collab passes them on. */
	classes: { name: string; system: string; hosts: number }[] = [];
	environments: Record<string, { lease: string; class: string; state: string; host?: string; position?: number; created: string; ends_at?: string }[]> = {};
	/** Each teammate's published config content, and its secrets by name. */
	teammateConfig: Record<string, { version: number; content: Record<string, unknown> }> = {};
	secrets: Record<string, { name: string; set_at: string }[]> = {};
	/** What a runner reports about its machine, by automation. */
	runnerInfo: Record<string, Record<string, unknown>[]> = {};
	/** The next call to a route, by `METHOD pathname-suffix`, fails with 503. */
	failNext = new Set<string>();
	/** Every write, for a test to read. */
	writes: { method: string; path: string; body: unknown }[] = [];

	list(id: string) {
		return this.lists.find((list) => list.id === id);
	}

	addList(name: string, owner = this.me): List {
		const list: List = { id: id("lst"), name, created_by: owner, members: [{ user_id: owner, role: "owner", source: "manual" }] };
		this.lists.push(list);
		return list;
	}

	addItem(title: string, list?: string, owner = this.me): Item {
		const item: Item = { id: id("wi"), title, work_group_id: list, owners: [owner], collaborators: [], rounds: 0, status: "todo", version: 1, links: [] };
		this.items.push(item);
		return item;
	}

	/** A trigger's title for a signal: `{summary}` and `{field}` filled in, the trigger's name when empty. */
	signalTitle(trigger: Pick<Trigger, "title" | "name">, signal: Pick<Signal, "summary" | "fields">): string {
		const title = trigger.title.replace(/\{(\w+)\}/g, (_, key: string) => (key === "summary" ? signal.summary : String(signal.fields[key] ?? "")));
		return title.trim() === "" ? trigger.name : title;
	}

	/** The first active trigger of the signal's source that matches it, as collab orders them. */
	triggerFor(signal: Pick<Signal, "work_group_id" | "kind" | "fields">): Trigger | undefined {
		return this.triggers
			.filter((t) => t.work_group_id === signal.work_group_id && t.state === "active" && t.source === signal.kind)
			.sort((a, b) => a.position - b.position)
			.find((t) => t.match.every((c) => (c.op === "in" ? (c.value as unknown[]).includes(signal.fields[c.field]) : signal.fields[c.field] === c.value)));
	}

	/** Starts a signal's task, by a trigger or by the owner who started it. */
	startSignal(signal: Signal, trigger: Trigger | undefined, by: string, title?: string): Item {
		const list = this.list(signal.work_group_id);
		const item = this.addItem(title ?? (trigger === undefined ? signal.summary : this.signalTitle(trigger, signal)), signal.work_group_id, by.startsWith("trg_") ? (list?.created_by ?? this.me) : by);
		const stage = list?.workflow?.stages.find((each) => each.id === trigger?.stage) ?? list?.workflow?.stages[0];
		if (stage !== undefined) this.move(item, by, stage, "started", "");
		Object.assign(signal, { state: "started", reason: undefined, item_id: item.id, settled_by: by, ...(trigger === undefined ? {} : { trigger_id: trigger.id }) });
		this.event(item.id, by, "item.created", { origin: "signal", signal_id: signal.id, signal_kind: signal.kind, signal_source: signal.source });
		return item;
	}

	/** A finding an agent reports from an item, taken as collab's work_report takes it. */
	report(list: List, by: string, kind: string, summary: string, fields: Record<string, unknown> = {}, from?: Item): Signal {
		const signal: Signal = { id: id("sig"), work_group_id: list.id, kind, source: "report", source_id: by, summary, fields, depth: 0, ...(from === undefined ? {} : { cause_item: from.id }), state: "unhandled", created_at: now(), count: 1, latest_at: now() };
		this.signals.push(signal);
		const trigger = this.triggerFor(signal);
		if (trigger === undefined) return signal;
		if (trigger.mode === "ask") Object.assign(signal, { state: "held", reason: "ask", trigger_id: trigger.id });
		else this.startSignal(signal, trigger, trigger.id);
		if (from !== undefined) this.event(from.id, by, "signal.reported", { signal_id: signal.id, signal_kind: kind, outcome: signal.state });
		return signal;
	}

	event(item: string, actor: string, kind: string, detail: Record<string, unknown>) {
		this.events.push({ id: id("evt"), item_id: item, actor_user_id: actor, kind, detail, at: now() });
		if (kind !== "work.agent_stalled") delete this.stalled[item];
	}

	/**
	 * Marks an agent on an item as collab does when its run ends with it holding the item: by default a done run that
	 * didn't act, naming notified.
	 */
	stall(item: Item, agent: string, notified: string, how: { state?: string; reason?: string; stopped_by?: string } = {}) {
		this.event(item.id, "system:sweep", "work.agent_stalled", { user_id: agent, firing: "fir_1", state: how.state ?? "done", ...(how.reason ? { reason: how.reason } : {}) });
		this.stalled[item.id] = [{ user_id: agent, since: now(), firing: "fir_1", notified, state: how.state ?? "done", reason: how.reason ?? "", stopped_by: how.stopped_by ?? "" }];
	}

	/** Moves an item as collab does, keeping a hand-off. A stage that needs approvals goes to all its holders. */
	move(item: Item, by: string, to: Stage | undefined, result: string, note: string, output: Record<string, unknown> = {}, when?: string, approvers?: string[]) {
		const holders = to === undefined ? [] : to.approvals !== undefined ? to.holders : [to.holders[0] as string];
		const handoff: Handoff = { id: id("hof"), item: item.id, from_stage: item.stage, to_stage: to?.id, result, round: item.rounds, by, to: holders[0], note, output, at: now(), ...(approvers === undefined ? {} : { approvers }) };
		this.handoffs.push(handoff);
		if (to === undefined) item.status = "done";
		else {
			if (!holders.every((holder) => item.owners.includes(holder))) item.collaborators = [...new Set([...item.collaborators, ...item.owners])];
			item.owners = holders;
		}
		item.stage = to?.id;
		item.version++;
		for (const q of this.questions) if (q.item_id === item.id && q.state === "open" && !item.owners.includes(q.asker)) q.state = "closed";
		this.event(item.id, by, "workflow.moved", { from_stage: handoff.from_stage, to_stage: handoff.to_stage, to: handoff.to, result: result === "started" ? undefined : result, note, handoff_id: handoff.id, ...(when === undefined || when === "" ? {} : { when }) });
	}

	/**
	 * A code host delivery's move, as collab makes it for an item whose stage takes the event: merged passes, checks_failed
	 * sends it back, closed goes to the lead. The hook is the maker, with source code_host.
	 */
	codeMove(item: Item, hook: string, event: "merged" | "checks_failed" | "closed", note = "") {
		const wf = this.list(item.work_group_id as string)?.workflow as Workflow;
		const at = wf.stages.findIndex((stage) => stage.id === item.stage);
		const stage = wf.stages[at] as Stage;
		const to = event === "merged" ? wf.stages[at + 1] : event === "checks_failed" ? wf.stages.find((each) => each.id === stage.on_changes) : undefined;
		const result = event === "merged" ? "pass" : event === "checks_failed" ? "changes" : "lead";
		if (event === "checks_failed") item.rounds++;
		const holders = to === undefined ? (event === "closed" ? [wf.lead] : []) : [to.holders[0] as string];
		const handoff: Handoff = { id: id("hof"), item: item.id, from_stage: item.stage, to_stage: to?.id, result, round: item.rounds, by: hook, to: holders[0], note, output: {}, at: now(), source: "code_host" };
		this.handoffs.push(handoff);
		if (event === "merged" && to === undefined) item.status = "done";
		else item.owners = holders;
		item.stage = to?.id;
		item.version++;
		this.event(item.id, hook, "workflow.moved", {
			from_stage: handoff.from_stage, to_stage: handoff.to_stage ?? "", to: handoff.to ?? "", result: event === "closed" ? undefined : result, note, handoff_id: handoff.id,
			source: "code_host", hook_id: hook, delivery_id: id("dlv"), code_event: event, ...(event === "merged" && to === undefined ? { done: true } : {}), ...(event === "closed" ? { reason: "pull_request_closed" } : {}),
		});
	}

	itemView(item: Item) {
		const list = item.work_group_id === undefined ? undefined : this.list(item.work_group_id);
		const wf = list?.workflow;
		const at = wf?.stages.findIndex((stage) => stage.id === item.stage) ?? -1;
		const stage = at >= 0 ? wf?.stages[at] : undefined;
		const ways = wf === undefined || at < 0 ? [] : this.waysOf(wf, at);
		const next = ways.length === 1 ? wf?.stages.find((each) => each.id === ways[0]?.stage) : undefined;
		const back = wf?.stages.find((each) => each.id === stage?.on_changes);
		const checked = ways.some((way) => way.if !== undefined);
		const place =
			wf === undefined
				? undefined
				: {
						workflow: wf,
						stage: stage ?? null,
						rounds: item.rounds,
						...(wf.lead.startsWith("acc_") ? { autonomy_used: this.autonomyUsed[item.id] ?? 0 } : {}),
						...(stage === undefined
							? {}
							: ways.length > 1
								? { ways: ways.map((way) => { const to = wf.stages.find((each) => each.id === way.stage) as Stage; return { stage: to.id, name: to.name, to: to.holders[0], when: way.when, ...(way.if === undefined ? {} : { if: way.if }) }; }) }
								: { pass: next === undefined ? { done: true } : { stage: next.id, name: next.name, to: next.holders[0], ...(ways[0]?.when ? { when: ways[0].when } : {}) } }),
						...(back === undefined ? {} : { changes: { stage: back.id, name: back.name, to: back.holders[0] } }),
						...(checked ? { checked: true } : {}),
						...(stage?.approvals === undefined ? {} : { approvals: { needed: stage.approvals, given: this.approved(item) } }),
					};
		const owner = item.owners.includes(this.me);
		return {
			...item,
			description: "",
			priority: "normal",
			due_at: null,
			creator_id: this.me,
			created_at: now(),
			updated_at: now(),
			can: { edit: true, cancel: owner, claim: false, send: owner, delete: owner, manage_people: owner },
			pending_offers: [],
			working: this.working[item.id] ?? [],
			stalled: (this.stalled[item.id] ?? []).map(({ user_id, since, firing, state, reason, stopped_by }) => ({ user_id, since, firing, state, reason, stopped_by })),
			moves: [],
			type: "collab.task",
			fields: {},
			questions: this.questions.filter((q) => q.item_id === item.id && q.state === "open"),
			...(place === undefined ? {} : { workflow: place }),
		};
	}

	/** Who approved the item at its stage since it last came there. */
	approved(item: Item): string[] {
		const here = this.handoffs.filter((h) => h.item === item.id);
		const since = here.findLastIndex((h) => h.to_stage === item.stage && h.result !== "approved");
		return here.slice(since + 1).filter((h) => h.result === "approved" && h.from_stage === item.stage).map((h) => h.by);
	}

	/** Who passed or approved one of `stages` for the item since it last started. */
	excluded(item: Item, stages: string[]): string[] {
		const here = this.handoffs.filter((h) => h.item === item.id);
		const since = here.findLastIndex((h) => h.result === "started");
		return here.slice(since + 1).filter((h) => (h.result === "pass" || h.result === "approved") && stages.includes(h.from_stage ?? "")).map((h) => h.by);
	}

	/** The ways a stage goes on to, as collab works them out: its own, or the next stage in order, or none after the last. */
	waysOf(wf: Workflow, at: number): Way[] {
		const own = wf.stages[at]?.next ?? [];
		if (own.length > 0) return own;
		const next = wf.stages[at + 1];
		return next === undefined ? [] : [{ stage: next.id }];
	}

	/** Collab's checks on a saved workflow, which answer invalid_workflow. */
	checkWorkflow(stages: Stage[]): string | undefined {
		if (stages.length === 0 || stages.length > 12) return "invalid_request";
		// Ways go forward only, a split names when for each, none after the last, and every stage is reached.
		const reached = new Set([stages[0]?.id]);
		for (const [at, stage] of stages.entries()) {
			const ways = stage.next ?? [];
			if (ways.length > 4 || (at === stages.length - 1 && ways.length > 0)) return "invalid_workflow";
			if (ways.some((way) => stages.findIndex((each) => each.id === way.stage) <= at)) return "invalid_workflow";
			const checked = ways.filter((way) => way.if !== undefined);
			if (checked.length === 0 && ways.length > 1 && ways.some((way) => (way.when ?? "").trim() === "")) return "invalid_workflow";
			if (checked.length > 0 && ways.length - checked.length !== 1) return "invalid_workflow";
			if (!reached.has(stage.id)) return "invalid_workflow";
			for (const way of ways.length > 0 ? ways : stages[at + 1] === undefined ? [] : [{ stage: stages[at + 1]?.id }]) reached.add(way.stage);
		}
		for (const stage of stages) {
			const outputs = stage.outputs;
			if (outputs === undefined) continue;
			const keys = Object.keys(outputs.properties);
			if (keys.length > 12) return "invalid_workflow";
			if (keys.some((key) => !/^[a-z][a-z0-9_]{0,62}$/.test(key) || !["string", "integer", "number", "boolean", "link"].includes((outputs.properties[key] as Output).type))) return "invalid_workflow";
			if ((outputs.required ?? []).some((key) => !keys.includes(key))) return "invalid_workflow";
		}
		// Gates: people only holds no agent; approvals 2 to 5 on a people-only stage with that many holders; separation from
		// earlier stages; conditions on the stage's own choice or yes/no outputs, or a way's on the priority.
		const closed = (stage: Stage, condition: Condition, way: boolean) => {
			if (way && condition.field === "item.priority") return condition.in.every((value) => ["low", "normal", "high"].includes(value as string));
			const field = stage.outputs?.properties[condition.field.replace(/^output\./, "")];
			if (!condition.field.startsWith("output.") || field === undefined || condition.in.length === 0) return false;
			return field.type === "boolean" ? condition.in.every((value) => typeof value === "boolean") : field.enum !== undefined && condition.in.every((value) => field.enum?.includes(value));
		};
		for (const [at, stage] of stages.entries()) {
			if (stage.people_only === true && stage.holders.some((holder) => holder.startsWith("acc_"))) return "invalid_workflow";
			if (stage.approvals !== undefined && (stage.people_only !== true || stage.approvals < 2 || stage.approvals > 5 || stage.approvals > stage.holders.length)) return "invalid_workflow";
			if ((stage.not_held_by ?? []).some((other) => stages.findIndex((each) => each.id === other) >= at || stages.findIndex((each) => each.id === other) < 0)) return "invalid_workflow";
			if ((stage.pass_if ?? []).some((condition) => !closed(stage, condition, false))) return "invalid_workflow";
			if ((stage.next ?? []).some((way) => way.if !== undefined && !closed(stage, way.if, true))) return "invalid_workflow";
			const events = stage.code_events ?? [];
			if (events.some((event) => !["merged", "checks_failed", "closed"].includes(event))) return "invalid_workflow";
			if (events.includes("merged") && ((stage.outputs?.required.length ?? 0) > 0 || stage.approvals !== undefined || (stage.pass_if ?? []).length > 0 || ((stage.next ?? []).length > 1 && !(stage.next ?? []).some((way) => way.if !== undefined)))) return "invalid_workflow";
			if (events.includes("checks_failed") && (stage.on_changes ?? "") === "") return "invalid_workflow";
		}
		return undefined;
	}

	/** Collab's check of a pass's output: each key missing, invalid or unknown. */
	checkOutput(outputs: Outputs | undefined, output: Record<string, unknown>): Record<string, string> {
		const problems: Record<string, string> = {};
		const properties = outputs?.properties ?? {};
		for (const [key, value] of Object.entries(output)) {
			const field = properties[key];
			if (field === undefined) problems[key] = "unknown";
			else if (field.type === "link" && (typeof value !== "string" || !value.startsWith("https://"))) problems[key] = "invalid";
			else if (field.enum !== undefined && !field.enum.includes(value)) problems[key] = "invalid";
		}
		for (const key of outputs?.required ?? []) if (!(key in output) && problems[key] === undefined) problems[key] = "missing";
		return problems;
	}
}

/** Answers /api from the world. */
export async function serve(page: Page, world: World) {
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => handle(route, world));
}

function handle(route: Route, w: World) {
	const request = route.request();
	const url = new URL(request.url());
	const path = url.pathname;
	const method = request.method();
	const body = (method === "GET" || method === "DELETE" ? undefined : request.postDataJSON()) as Record<string, any> | undefined;
	const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
	const error = (status: number, code: string, message = code) => json({ error: code, message }, status);
	if (method !== "GET") w.writes.push({ method, path, body });
	for (const key of w.failNext) {
		const [m, suffix] = key.split(" ");
		if (m === method && path.endsWith(suffix as string)) {
			w.failNext.delete(key);
			return error(503, "unavailable", "the service is unavailable");
		}
	}
	const me = w.me;
	const person = (user: string) => w.people.find((p) => p.user_id === user);

	if (path === "/api/me") return json({ user_id: me, display_name: person(me)?.display_name ?? me, sign_in_name: me, active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: w.role }] });
	if (path === "/api/config")
		return json({ agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/account", unavailable_modules: [], modules: ["collab", "agents", "automations"].map((id) => ({ id, api_version: 1, features: [] })) });
	if (path.endsWith("/notifications")) return json({ notifications: [], cursor: "" });

	// auth-server
	if (path === "/api/org/ten_a/agent-accounts" && method === "POST") {
		const account = { user_id: id("acc"), display_name: body?.display_name, manager_user_id: body?.manager_user_id };
		w.people.push({ user_id: account.user_id, display_name: account.display_name, agent: true });
		return json(account, 201);
	}
	if (path === "/api/org/ten_a/members") return json({ members: w.people.map((p) => ({ user_id: p.user_id, display_name: p.display_name, status: "active", role: p.user_id === me ? w.role : "member", kind: p.agent ? "agent" : "person" })) });
	if (path.endsWith("/permission-catalog")) return json({ modules: [], unavailable: [] });
	if (path.endsWith("/roles")) return json({ roles: [] });

	// t10-agent-control
	if (path === "/api/modules/agents/settings") return json({ default_agent: "assistant", disabled_agents: [], agents: w.agents });
	if (path === "/api/modules/agents/admin/teammates") {
		if (method === "POST") {
			const t: Teammate = { id: id("tm"), account: body?.account, agent: body?.agent, title: body?.title, state: "active", bundle_major: 1, created_by: me, created_at: now(), updated_at: now(), version: 1 };
			w.teammates.push(t);
			return json(t, 201);
		}
		return json({ teammates: w.teammates });
	}
	const teammate = /^\/api\/modules\/agents\/admin\/teammates\/([^/]+)$/.exec(path);
	if (teammate !== null) {
		const t = w.teammates.find((each) => each.id === teammate[1]);
		if (t === undefined) return error(404, "not_found");
		if (method === "PATCH") {
			Object.assign(t, body);
			return json(t);
		}
		return json({ teammate: t, config: w.teammateConfig[t.id] ?? { version: 1, content: {} }, models: [], keep_tools: [] });
	}
	const teammateConfig = /^\/api\/modules\/agents\/admin\/teammates\/([^/]+)\/config$/.exec(path);
	if (teammateConfig !== null && method === "PUT") {
		const t = w.teammates.find((each) => each.id === teammateConfig[1]);
		const current = w.teammateConfig[teammateConfig[1] as string] ?? { version: 1, content: {} };
		if (t === undefined) return error(404, "not_found");
		if (body?.version !== current.version) return error(409, "version_conflict");
		const hosting = body?.content?.hosting;
		if (hosting !== undefined && !w.agents.some((a) => a.name === t.agent && a.external)) return error(400, "invalid_config");
		w.teammateConfig[t.id] = { version: current.version + 1, content: body?.content };
		return json({ teammate: t, config: w.teammateConfig[t.id], models: [], keep_tools: [] });
	}
	const secret = /^\/api\/modules\/agents\/admin\/teammates\/([^/]+)\/secrets(?:\/([^/]+))?$/.exec(path);
	if (secret !== null) {
		const list = (w.secrets[secret[1] as string] ??= []);
		const name = decodeURIComponent(secret[2] ?? "");
		if (method === "GET") return json({ secrets: list });
		if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) return error(400, "invalid_name");
		w.secrets[secret[1] as string] = list.filter((each) => each.name !== name);
		if (method === "PUT") w.secrets[secret[1] as string]!.push({ name, set_at: now() });
		return route.fulfill({ status: 204 });
	}

	// t10-sandbox
	if (path === "/api/modules/sandbox/environments/classes") return w.classes.length === 0 ? error(404, "unknown_module") : json({ classes: w.classes });
	if (path === "/api/modules/agents/approvals") return json({ approvals: [] });

	// t10-automations
	if (path === "/api/modules/automations/admin/automations") {
		if (method === "POST") {
			const a: Automation = { id: id("aut"), name: body?.name, agent: body?.agent, instruction: body?.instruction, state: "active", trigger: "event", event_kinds: body?.event_kinds, principal: body?.principal, notify_user: body?.notify_user, runs_per_day: 24, target: body?.target };
			w.automations.push(a);
			return json(a, 201);
		}
		const principal = url.searchParams.get("principal");
		return json({ automations: w.automations.filter((a) => principal === null || a.principal === principal), runners: w.runners });
	}
	const runnerKey = /^\/api\/modules\/automations\/admin\/automations\/([^/]+)\/runner-key$/.exec(path);
	if (runnerKey !== null && method === "POST") {
		const key = `t10rk_${runnerKey[1]}`;
		w.runnerKeys[runnerKey[1] as string] = key;
		return json({ key, runner_key: { id: id("rk"), created_by: w.me, created_at: new Date().toISOString(), last_used_at: null, connected: false } });
	}
	const automation = /^\/api\/modules\/automations\/admin\/automations\/([^/]+)$/.exec(path);
	if (automation !== null) {
		const a = w.automations.find((each) => each.id === automation[1]);
		if (a === undefined) return error(404, "not_found");
		if (method === "PATCH") {
			Object.assign(a, body);
			return json(a);
		}
		return json({ automation: a, firings: [], runner_key: null, runners: w.runnerInfo[a.id] ?? [], archive_available: false });
	}
	if (path === "/api/modules/automations/automations") return json({ automations: [] });
	const stopping = path.match(/^\/api\/modules\/automations\/firings\/([^/]+)\/stop$/);
	if (stopping !== null && method === "POST") {
		const run = w.runs.find((one) => one.id === stopping[1] && (one.state === "running" || one.state === "claimed"));
		if (run === undefined) return json({ error: { code: "not_found", message: "no run of yours to stop" } }, 404);
		Object.assign(run, { state: "stopped", stopped_by: "usr_a", finished_at: now() });
		return json(run);
	}
	if (path === "/api/modules/automations/firings") return json({ firings: w.runs.filter((run) => run.ref === url.searchParams.get("ref")) });

	// t10-collab
	const c = "/api/modules/collab";
	if (path === `${c}/people`) return json({ people: w.people.map((p) => ({ ...p, org_unit_id: "" })) });
	if (path === `${c}/units`) return json({ units: [] });
	if (path.startsWith(`${c}/offers`)) return json({ offers: [] });
	// Collab no longer takes the old names, so a call here that sends one is a rename Workbench missed.
	const old = /\/lists?(\/|$)|intake-lists/.test(path) || url.searchParams.has("list") || url.searchParams.get("view") === "list" ||
		(body !== undefined && body !== null && ["list_id", "lists"].some((key) => key in body));
	if (path.startsWith(c) && old) return error(400, "old_name");
	const intake = /^\/api\/modules\/collab\/admin\/agents\/([^/]+)\/intake$/.exec(path);
	if (intake !== null) {
		const account = intake[1] as string;
		if (method === "PUT") w.intake[account] = { user_id: account, everyone: body?.everyone ?? false, units: body?.units ?? [], work_groups: body?.work_groups ?? [] };
		return json(w.intake[account] ?? { user_id: account, everyone: false, units: [], work_groups: [] });
	}
	if (path === `${c}/admin/intake-work-groups`) return json({ work_groups: w.lists.map((l) => ({ id: l.id, name: l.name, archived: false })) });
	if (path === `${c}/work-groups`) {
		if (method === "POST") {
			const again = w.lists.find((l) => l.ref !== undefined && l.ref === body?.client_ref && l.created_by === me);
			if (again !== undefined) return json(again, 201);
			const list = w.addList(body?.name);
			list.ref = body?.client_ref;
			if (body?.template !== undefined) list.template = body.template;
			return json(list, 201);
		}
		return json({ work_groups: w.lists.filter((l) => l.members.some((m) => m.user_id === me)).map((l) => ({ ...l, has_workflow: l.workflow !== undefined, counts: { open: w.items.filter((i) => i.work_group_id === l.id && i.status !== "done").length, unclaimed: 0, members: l.members.length } })) });
	}
	const list = /^\/api\/modules\/collab\/work-groups\/([^/]+)(\/.*)?$/.exec(path);
	if (list !== null) {
		const l = w.list(list[1] as string);
		if (l === undefined) return error(404, "not_found");
		const rest = list[2] ?? "";
		const owner = l.members.some((m) => m.user_id === me && m.role === "owner");
		const member = /^\/members\/(.+)$/.exec(rest);
		if (member !== null) {
			if (!owner) return error(403, "forbidden");
			const was = l.members.find((m) => m.user_id === member[1]);
			l.members = l.members.filter((m) => m.user_id !== member[1]);
			const teamRole = body?.team_role ?? was?.team_role;
			if (method === "PUT") l.members.push({ user_id: member[1] as string, role: body?.role ?? "member", source: "manual", ...(teamRole === undefined || teamRole === "" ? {} : { team_role: teamRole }) });
			return route.fulfill({ status: 204 });
		}
		const isMember = l.members.some((m) => m.user_id === me);
		const recent = (match: (sig: Signal) => boolean) => w.signals.filter((sig) => sig.work_group_id === l.id && match(sig)).reverse().slice(0, 10).map((sig) => ({ signal_id: sig.id, source: sig.source, state: sig.state, ...(sig.reason === undefined ? {} : { reason: sig.reason }), ...(sig.item_id === undefined ? {} : { item_id: sig.item_id }), at: sig.created_at }));
		const triggerView = (t: Trigger) => ({ ...t, recent: recent((sig) => sig.trigger_id === t.id) });
		const mine = () => w.triggers.filter((t) => t.work_group_id === l.id).sort((a, b) => a.position - b.position);
		if (rest === "/signal-kinds" && method === "GET") return isMember ? json({ kinds: w.kinds.filter((k) => k.work_group_id === l.id) }) : error(404, "not_found");
		const kindPut = /^\/signal-kinds\/([a-z][a-z0-9_]*)$/.exec(rest);
		if (kindPut !== null && method === "PUT") {
			if (!owner) return error(403, "forbidden");
			if (String(body?.title ?? "").trim() === "") return error(400, "invalid_signal_kind");
			const kind: SignalKind = { name: kindPut[1] as string, work_group_id: l.id, title: body?.title, report_when: body?.report_when ?? "", fields: body?.fields ?? {}, key_fields: body?.key_fields ?? [], open_to_org: body?.open_to_org === true };
			w.kinds = [...w.kinds.filter((k) => !(k.work_group_id === l.id && k.name === kind.name)), kind];
			return json(kind);
		}
		if (rest === "/triggers" && method === "GET") return isMember ? json({ triggers: mine().map(triggerView), event_triggers: false }) : error(404, "not_found");
		if (rest === "/triggers" && method === "POST") {
			if (!owner) return error(403, "forbidden");
			const from = w.signals.find((sig) => sig.id === body?.from_signal && sig.work_group_id === l.id);
			const t: Trigger = { id: id("trg"), work_group_id: l.id, position: mine().length + 1, name: body?.name ?? from?.kind ?? "", source_kind: body?.source_kind ?? from?.source ?? "", source: body?.source ?? from?.kind ?? "", match: body?.match ?? [], title: body?.title ?? (from === undefined ? "" : "{summary}"), stage: body?.stage ?? "", priority: body?.priority ?? "normal", mode: body?.mode ?? "start", per_day: body?.per_day ?? 20, state: "active" };
			if (t.name.trim() === "" || !["report", "hook", "event"].includes(t.source_kind)) return error(400, "invalid_trigger");
			if (t.source_kind === "report" && !w.kinds.some((k) => k.work_group_id === l.id && k.name === t.source)) return error(400, "invalid_trigger", "the work group has no such kind");
			if (mine().length >= 20) return error(400, "too_many_triggers");
			w.triggers.push(t);
			if (from !== undefined) w.startSignal(from, t, me);
			return json(triggerView(t), 201);
		}
		if (rest === "/triggers/order" && method === "PUT") {
			if (!owner) return error(403, "forbidden");
			(body?.order as string[]).forEach((each, index) => {
				const t = w.triggers.find((one) => one.id === each && one.work_group_id === l.id);
				if (t !== undefined) t.position = index + 1;
			});
			return json({ triggers: mine().map(triggerView) });
		}
		const tested = /^\/triggers\/([^/]+)\/test$/.exec(rest);
		if (tested !== null && method === "POST") {
			const t = w.triggers.find((one) => one.id === tested[1] && one.work_group_id === l.id);
			if (!owner || t === undefined) return error(owner ? 404 : 403, owner ? "not_found" : "forbidden");
			const sample = { work_group_id: l.id, kind: t.source, summary: String(body?.summary ?? ""), fields: (body?.fields ?? {}) as Record<string, unknown> };
			if (w.triggerFor(sample)?.id !== t.id) return json({ outcome: "no_match" });
			const stage = l.workflow?.stages.find((each) => each.id === t.stage) ?? l.workflow?.stages[0];
			return json({ outcome: t.mode === "ask" ? "would_hold" : "would_start", ...(t.mode === "ask" ? { reason: "ask" } : {}), task: { title: w.signalTitle(t, sample), priority: t.priority, ...(stage === undefined ? {} : { stage: stage.id, stage_name: stage.name, holder: stage.holders[0] }) } });
		}
		const oneTrigger = /^\/triggers\/([^/]+)$/.exec(rest);
		if (oneTrigger !== null) {
			const t = w.triggers.find((one) => one.id === oneTrigger[1] && one.work_group_id === l.id);
			if (!owner || t === undefined) return error(owner ? 404 : 403, owner ? "not_found" : "forbidden");
			if (method === "DELETE") {
				w.triggers = w.triggers.filter((one) => one.id !== t.id);
				return route.fulfill({ status: 204 });
			}
			Object.assign(t, body);
			return json(triggerView(t));
		}
		if (rest === "/signal-hooks" || rest.startsWith("/signal-hooks/")) {
			if (!owner) return error(isMember ? 403 : 404, "forbidden");
			if (rest === "/signal-hooks" && method === "GET") return json({ hooks: w.signalHooks.filter((h) => h.work_group_id === l.id).map((h) => ({ ...h, deliveries: recent((sig) => sig.source === "hook" && sig.source_id === h.id) })) });
			if (rest === "/signal-hooks" && method === "POST") {
				if (String(body?.name ?? "").trim() === "" || !["t10", "any"].includes(body?.shape)) return error(400, "invalid_request");
				const hookID = `sh_${(++seq).toString(16).padStart(32, "0")}`;
				const hook: SignalHook = { id: hookID, work_group_id: l.id, name: String(body?.name).trim(), shape: body?.shape, ...(body?.key_path === undefined ? {} : { key_path: body.key_path }), path: `/hooks/v1/signals/${hookID}`, created_at: now() };
				w.signalHooks.push(hook);
				return json({ ...hook, deliveries: [], secret: "e".repeat(64) }, 201);
			}
			const gone = /^\/signal-hooks\/(.+)$/.exec(rest);
			if (gone !== null && method === "DELETE") {
				w.signalHooks = w.signalHooks.filter((h) => h.id !== gone[1]);
				return route.fulfill({ status: 204 });
			}
			return error(404, "not_found");
		}
		const waiting = () => w.signals.filter((sig) => sig.work_group_id === l.id && (sig.state === "held" || sig.state === "unhandled"));
		if (rest === "/signals" && method === "GET") return isMember ? json({ signals: waiting(), next_cursor: "" }) : error(404, "not_found");
		if (rest === "/signals/settle" && method === "POST") {
			if (!owner) return error(403, "forbidden");
			const all = waiting().filter((sig) => sig.kind === body?.kind);
			let started = 0;
			for (const sig of all) {
				const t = w.triggers.find((one) => one.id === sig.trigger_id);
				if (body?.action === "dismiss") Object.assign(sig, { state: "dismissed", settled_by: me });
				else if (t !== undefined) {
					w.startSignal(sig, t, me);
					started++;
				}
			}
			return json(body?.action === "dismiss" ? { started: 0, dismissed: all.length, left: 0 } : { started, dismissed: 0, left: all.length - started });
		}
		const settled = /^\/signals\/([^/]+)\/(start|dismiss)$/.exec(rest);
		if (settled !== null && method === "POST") {
			const sig = waiting().find((one) => one.id === settled[1]);
			if (!owner) return error(403, "forbidden");
			if (sig === undefined) return error(409, "signal_not_waiting");
			if (settled[2] === "dismiss") Object.assign(sig, { state: "dismissed", settled_by: me });
			else w.startSignal(sig, w.triggers.find((one) => one.id === sig.trigger_id), me, typeof body?.title === "string" && body.title !== "" ? body.title : undefined);
			return json(sig);
		}
		if (rest === "/code-hooks" || rest.startsWith("/code-hooks/")) {
			if (w.codeHooksOff) return error(503, "code_hooks_off", "code host hooks aren't set up on this deployment");
			if (!owner) return error(l.members.some((m) => m.user_id === me) ? 403 : 404, "forbidden");
			if (rest === "/code-hooks" && method === "GET") return json({ hooks: w.hooks.filter((h) => h.work_group_id === l.id) });
			if (rest === "/code-hooks" && method === "POST") {
				if (body?.provider !== "github" || String(body?.name ?? "").trim() === "") return error(400, "invalid_request");
				if (w.hooks.filter((h) => h.work_group_id === l.id).length >= 5) return error(400, "too_many_hooks");
				const hookID = `hk_${(++seq).toString(16).padStart(32, "0")}`;
				const hook: CodeHook = { id: hookID, work_group_id: l.id, provider: "github", name: String(body?.name).trim(), path: `/hooks/v1/code/${hookID}`, created_by: me, created_at: now(), deliveries: [] };
				w.hooks.push(hook);
				return json({ ...hook, secret: "f".repeat(64) }, 201);
			}
			const gone = /^\/code-hooks\/(.+)$/.exec(rest);
			if (gone !== null && method === "DELETE") {
				if (!w.hooks.some((h) => h.id === gone[1] && h.work_group_id === l.id)) return error(404, "not_found");
				w.hooks = w.hooks.filter((h) => h.id !== gone[1]);
				return route.fulfill({ status: 204 });
			}
			return error(404, "not_found");
		}
		if (rest === "/workflow" && method === "PUT") {
			if (!owner) return error(403, "forbidden");
			const stages = (body?.stages ?? []) as Stage[];
			const bad = w.checkWorkflow(stages);
			if (bad !== undefined) return error(400, bad);
			const unknown = stages.find((stage) => stage.environment !== undefined && !w.classes.some((each) => each.name === stage.environment));
			if (unknown !== undefined) return json({ error: "unknown_environment", message: `stage ${unknown.name} names environment ${unknown.environment}, which this deployment doesn't offer`, stage: unknown.name, stage_id: unknown.id, environment: unknown.environment }, 422);
			for (const stage of stages)
				for (const holder of stage.holders)
					if (holder.startsWith("acc_") && !(w.intake[holder]?.everyone || w.intake[holder]?.work_groups.includes(l.id))) return error(422, "holder_not_accepting");
			// Collab's lead checks: an agent lead is a member that takes the work group's work, with an owner who's a person to escalate to.
			const lead: string = body?.lead ?? me;
			const agentLead = lead.startsWith("acc_");
			const escalate: string = body?.escalate_to ?? "";
			const autonomy: number = body?.autonomy ?? 5;
			if (agentLead && (escalate === "" || escalate.startsWith("acc_") || autonomy < 1 || autonomy > 20 || !l.members.some((m) => m.user_id === lead) || !l.members.some((m) => m.user_id === escalate && m.role === "owner") || !(w.intake[lead]?.everyone || w.intake[lead]?.work_groups.includes(l.id)))) return error(400, "invalid_workflow");
			l.workflow = {
				work_group_id: l.id, version: (l.workflow?.version ?? 0) + 1, stages: stages.map((s) => ({ ...s, holder: s.holders[0] })), rounds: body?.rounds ?? 3, lead, lead_kind: agentLead ? "agent" : "person",
				...(agentLead ? { escalate_to: escalate, autonomy } : {}), auto_start: body?.auto_start ?? false, updated_by: me, updated_at: now(),
			};
			return json(l.workflow);
		}
		if (rest === "/charter") {
			if (!owner) return error(403, "forbidden");
			if (method === "DELETE") {
				delete l.charter;
				return route.fulfill({ status: 204 });
			}
			l.charter = { text: body?.text, by: me, at: now() };
			return json(l.charter);
		}
		if (rest === "" && method === "PATCH") {
			if (!owner) return error(403, "forbidden");
			if (body?.archived !== undefined) l.archived_at = body.archived ? now() : null;
			if (body?.name !== undefined) l.name = body.name;
			return json(l);
		}
		if (rest === "") return l.members.some((m) => m.user_id === me) ? json(l) : error(404, "not_found");
	}
	if (path === `${c}/signals/waiting`) {
		const owned = new Set(w.lists.filter((l) => l.members.some((m) => m.user_id === me && m.role === "owner")).map((l) => l.id));
		return json({ signals: w.signals.filter((sig) => owned.has(sig.work_group_id) && (sig.state === "held" || sig.state === "unhandled")) });
	}
	if (path === `${c}/work-items`) {
		if (method === "POST") {
			const item = w.addItem(body?.title, body?.work_group_id);
			const wf = body?.work_group_id === undefined ? undefined : w.list(body.work_group_id)?.workflow;
			if (wf?.auto_start) w.move(item, me, wf.stages[0], "started", "");
			return json(w.itemView(item), 201);
		}
		const view = url.searchParams.get("view");
		const listId = url.searchParams.get("work_group");
		const items = w.items.filter((i) =>
			view === "asked" ? w.questions.some((q) => q.item_id === i.id && q.to === me && q.state === "open") : view === "stalled" ? (w.stalled[i.id] ?? []).some((mark) => mark.notified === me) : view === "work_group" ? i.work_group_id === listId : view === "owned" ? i.owners.includes(me) : true,
		);
		return json({ items: items.map((i) => w.itemView(i)), next_cursor: "" });
	}
	const item = /^\/api\/modules\/collab\/work-items\/([^/]+)(\/.*)?$/.exec(path);
	if (item !== null) {
		const i = w.items.find((each) => each.id === item[1]);
		if (i === undefined) return error(404, "not_found");
		const rest = item[2] ?? "";
		if (rest === "") {
			const from = w.signals.find((sig) => sig.item_id === i.id && sig.state === "started");
			const origin = from === undefined ? {} : { origin: { signal_id: from.id, kind: from.kind, source: from.source, by: from.source_id, ...(from.settled_by?.startsWith("trg_") ? { trigger_id: from.settled_by } : { started_by: from.settled_by }), ...(from.cause_item === undefined ? {} : { cause_item: from.cause_item }), summary: from.summary, at: from.created_at } };
			return json({ ...w.itemView(i), ...origin });
		}
		if (rest === "/signals") return json({ signals: w.signals.filter((sig) => sig.item_id === i.id), next_cursor: "" });
		if (rest === "/events") return json({ events: w.events.filter((e) => e.item_id === i.id), next_cursor: "" });
		// Collab's door to t10-sandbox: anyone who reads the item sees its environments; its holders, the work group's
		// owners and admins release one.
		if (rest === "/environments") return json({ environments: w.environments[i.id] ?? [] });
		const release = /^\/environments\/([^/]+)\/release$/.exec(rest);
		if (release !== null && method === "POST") {
			const env = (w.environments[i.id] ?? []).find((each) => each.lease === release[1]);
			if (env === undefined) return error(404, "not_found");
			const owner = w.list(i.work_group_id ?? "")?.members.some((m) => m.user_id === me && m.role === "owner") === true;
			if (!i.owners.includes(me) && !owner && w.role !== "admin") return error(403, "forbidden");
			env.state = "released";
			return json({ lease: env.lease, released_by: me }, 202);
		}
		if (rest === "/comments" && method === "POST") {
			// A comment wakes the agents it mentions.
			for (const user of (body?.mentions ?? []) as string[]) if (user.startsWith("acc_")) w.working[i.id] = [{ user_id: user, since: now() }];
			w.event(i.id, me, "comment.added", {});
			return json({ id: id("cmt"), author_id: me, body: body?.body, created_at: now() }, 201);
		}
		if (rest === "/comments") return json({ comments: [], next_cursor: "" });
		if (rest === "/resume" && method === "POST") {
			// Wakes the agent holding it, with no comment.
			const agent = String(body?.agent ?? "");
			if (!i.owners.includes(agent)) return error(409, "not_held");
			w.working[i.id] = [{ user_id: agent, since: now() }];
			w.event(i.id, me, "agent.resumed", { user_id: agent });
			return route.fulfill({ status: 204 });
		}
		if (rest === "/handoffs") return json({ handoffs: w.handoffs.filter((h) => h.item === i.id) });
		if (rest === "/questions") return json({ questions: w.questions.filter((q) => q.item_id === i.id) });
		if (rest === "/stage" && method === "POST") {
			const wf = w.list(i.work_group_id as string)?.workflow as Workflow;
			const stage = body?.stage === undefined ? wf.stages[0] : wf.stages.find((s) => s.id === body.stage);
			w.move(i, me, stage, body?.stage === undefined ? "started" : "moved", body?.note ?? "");
			return json(w.itemView(i));
		}
		if (rest === "/advance") {
			const wf = w.list(i.work_group_id as string)?.workflow as Workflow;
			const at = wf.stages.findIndex((s) => s.id === i.stage);
			const stage = wf.stages[at] as Stage;
			if (!i.owners.includes(me)) return error(403, "forbidden");
			if (stage.people_only === true && me.startsWith("acc_")) return error(403, "people_only");
			if ((stage.not_held_by ?? []).length > 0 && w.excluded(i, stage.not_held_by ?? []).includes(me)) return error(403, "separation_of_duties", "you did a stage this one is kept apart from");
			if (body?.result === "pass") {
				const problems = w.checkOutput(stage.outputs, body?.output ?? {});
				const named = Object.entries(problems).sort().map(([key, why]) => `${key} is ${why}`);
				if (named.length > 0) return json({ error: "output_invalid", message: `the output doesn't do for this stage: ${named.join(", ")}`, fields: problems }, 400);
				// As collab stores it: a link as {url}, and once in the item's links.
				const output: Record<string, unknown> = {};
				for (const [key, value] of Object.entries(body?.output ?? {})) {
					if (stage.outputs?.properties[key]?.type !== "link") {
						output[key] = value;
						continue;
					}
					output[key] = { url: value };
					if (!i.links.some((link) => link.url === value)) i.links.push({ id: id("lnk"), url: value as string, title: stage.outputs.properties[key]?.title ?? "", kind: "pull_request", added_by: me, created_at: now() });
				}
				const given = body?.output ?? {};
				const failed = (stage.pass_if ?? []).filter((condition) => !condition.in.includes(given[condition.field.replace(/^output\./, "")]));
				if (failed.length > 0) {
					const fields = Object.fromEntries(failed.map((condition) => [condition.field.replace(/^output\./, ""), condition.in]));
					const said = Object.entries(fields).sort().map(([key, values]) => `${key} must be ${values.join(" or ")}`);
					return json({ error: "gate_failed", message: `this stage passes only when ${said.join(", ")}: send the item back with changes, or fix it and pass again`, fields }, 409);
				}
				const ways = w.waysOf(wf, at);
				let way = ways.find((each) => each.stage === body?.to);
				if (ways.some((each) => each.if !== undefined)) {
					// Collab picks: the first way whose condition holds, else the fallback.
					const holds = (condition: Condition) => condition.in.includes(condition.field === "item.priority" ? "normal" : given[condition.field.replace(/^output\./, "")]);
					const picked = ways.find((each) => each.if !== undefined && holds(each.if)) ?? ways.find((each) => each.if === undefined);
					if (body?.to !== undefined && body.to !== picked?.stage) return error(409, "way_mismatch");
					way = picked;
				} else if (ways.length > 1 && way === undefined) return error(409, body?.to === undefined ? "choose_way" : "cant_skip");
				const onTo = way ?? ways[0];
				let approvers: string[] | undefined;
				if (stage.approvals !== undefined) {
					const given = w.approved(i);
					if (given.includes(me)) return error(409, "already_approved");
					if (given.length + 1 < stage.approvals) {
						w.handoffs.push({ id: id("hof"), item: i.id, from_stage: stage.id, result: "approved", round: i.rounds, by: me, note: body?.note ?? "", output, at: now() });
						i.version++;
						w.event(i.id, me, "workflow.approved", { stage: stage.id });
						return json(w.itemView(i));
					}
					approvers = [...given, me];
				}
				w.move(i, me, wf.stages.find((s) => s.id === onTo?.stage), "pass", body?.note ?? "", output, onTo?.when, approvers);
			} else {
				i.rounds++;
				w.move(i, me, wf.stages.find((s) => s.id === stage.on_changes), "changes", body?.note ?? "");
			}
			return json(w.itemView(i));
		}
	}
	const question = /^\/api\/modules\/collab\/questions\/([^/]+)(\/answer)?$/.exec(path);
	if (question !== null) {
		const q = w.questions.find((each) => each.id === question[1]);
		if (q === undefined) return error(404, "not_found");
		if (question[2] === "/answer") {
			if (q.to !== me) return error(403, "forbidden");
			if (q.state !== "open") return error(409, "not_open");
			Object.assign(q, { state: "answered", answer: body?.answer, answered_by: me, answered_at: now() });
			w.event(q.item_id, me, "question.answered", { question_id: q.id, asker: q.asker, to: q.to });
			return json(q);
		}
		if (q.asker !== me) return error(403, "forbidden");
		q.state = "withdrawn";
		return json(q);
	}
	if (path.startsWith("/api/modules/")) return json({ items: [], people: [], units: [], work_groups: [], proposals: [], entries: [], runs: [], firings: [] });
	const rpc = request.headers()["agent-method"];
	return json({ jsonrpc: "2.0", id: 1, result: rpc === "session.list" ? { sessions: [] } : rpc === "agents.list" ? { agents: [{ name: "assistant" }] } : {} });
}
