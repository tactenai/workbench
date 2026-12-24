import { ApiError, announceSignedOut, postJSON, request } from "../../lib/api.ts";
import type { Page } from "../../lib/paged.tsx";

export type Status = "todo" | "doing" | "done" | "cancelled";
export type Priority = "low" | "normal" | "high";

export type Item = {
	id: string;
	title: string;
	description: string;
	status: Status;
	priority: Priority;
	due_at: string | null;
	creator_id: string;
	work_group_id?: string;
	version: number;
	owners: string[];
	collaborators: string[];
	created_at: string;
	updated_at: string;
	/** What the caller may do to it. Only a single read has it. */
	can?: Can;
	/** Offers on it nobody has answered. Only a single read has it. */
	pending_offers?: Offer[];
	/** Agent teammates told about it lately that haven't acted since. Only a single read has it. */
	working?: { user_id: string; since: string }[];
	/** Agent teammates whose run ended without acting on it, until anyone acts. Only a single read has it. */
	stalled?: Mark[];
	/** The signal that started it, when one did. Only on a single read. */
	origin?: ItemOrigin;
	/** The latest comment that mentioned the reader, if they've done nothing on it since. Only a single read has it. */
	mention?: { from: string; body: string; at: string };
	/** Where its work happens elsewhere, such as the pull request an agent teammate opened. */
	links?: ItemLink[];
	/** Its stage on its list's workflow; left out off it. */
	stage?: string;
	/** Times it went back since it was started or put at a stage. */
	rounds?: number;
	/** Where it stands on its list's workflow. Only a single read of an item on a list with one has it. */
	workflow?: Place;
	/** A module's item type, or collab.task. See t10-collab's docs/types.md. */
	type?: string;
	/** The type's values, including any an earlier version declared, which are read-only. */
	fields?: Record<string, unknown>;
	/** Where it is in its type's lifecycle, when the type has states. Status is then the state's phase. */
	state?: string;
	/** The record it's about, `<module>:<type>:<id>`. */
	subject_ref?: string;
	/** `participants`: only its creator, owners and whoever it's offered to read it. */
	visibility?: "team" | "participants";
	/** The type's transitions the reader may take now. Only a single read has it. */
	moves?: Move[];
	/** Its open questions: who waits on whom, and since when. Only a single read has it. */
	questions?: Question[];
};

/** A field a type declares: a small part of JSON Schema, so any type can be drawn. */
export type TypeField = { type: "string" | "integer" | "number" | "boolean"; title?: string; maxLength?: number; enum?: (string | number | boolean)[] };
/** A module's item type, as collab resolves it for the tenant. Labels are the module's own words. */
export type ItemType = {
	id: string;
	owner_module: string;
	version: number;
	label: string;
	fields: { properties: Record<string, TypeField>; order: string[] };
	visibility: "team" | "participants";
	states?: Record<string, { phase: Status; label: string }>;
	state_order?: string[];
};
/** A move the reader may take: what it asks for, and where it goes. */
export type Move = { id: string; label?: string; to: string; requires?: string[]; payload?: ("reply" | "links")[]; note?: "required" };
export type MoveResult = { reply?: string; links?: { url: string; title: string }[] };

/**
 * A step of a list's workflow. The item goes to one of `holders` (`holder` is the first): the one that held it before, or else the least busy.
 * `on_changes` is the earlier stage an item goes back to when its holder finds something; `skip_when` says when the holder before may pass over it.
 * `next` are the ways it goes on to, each to a later stage with when to take it; left out, it goes on to the next stage in order.
 */
export type Stage = {
	id?: string;
	name: string;
	holders: string[];
	holder: string;
	on_changes?: string;
	guide?: string;
	skip_when?: string;
	outputs?: StageOutputs;
	next?: Way[];
	/** The work group's code host events that move a task at this stage without its holder (t10-collab's docs/code-host.md). */
	code_events?: CodeEvent[];
	/** The environment class (运行环境) the stage's work runs in, such as macos-xcode; t10-sandbox must offer it. */
	environment?: string;
} & Gates;
/** A code host event a stage may move on: merged passes it, checks_failed sends the task back, closed gives it to the lead. */
export type CodeEvent = "merged" | "checks_failed" | "closed";
export const CODE_EVENTS: CodeEvent[] = ["merged", "checks_failed", "closed"];
/**
 * A stage's gates, all off unless an owner turns them on: only people hold it; whoever did one of `not_held_by` doesn't;
 * `approvals` different people must pass it; its outputs must meet `pass_if`; only people may skip it with `skip_by: "people"`.
 */
export type Gates = { people_only?: boolean; not_held_by?: string[]; approvals?: number; pass_if?: Condition[]; skip_by?: "anyone" | "people" };
/** A closed check collab makes: `field` (`output.<key>` or `item.priority`) is one of `in`. */
export type Condition = { field: string; in: (string | number | boolean)[] };
/** A stage a stage goes on to, and when, such as "it's a bug": empty on a stage's only way. With `if`, collab takes it when the condition holds. */
export type Way = { stage: string; when?: string; if?: Condition };
/** A field a stage's pass fills: an item type's kinds, plus link, a URL with an optional title. */
export type OutputField = { type: "string" | "integer" | "number" | "boolean" | "link"; title?: string; enum?: (string | number | boolean)[] };
/** What a stage owes when its holder passes it, in the form item types use, and which of the fields are required. */
export type StageOutputs = { type?: "object"; properties: Record<string, OutputField>; order: string[]; required: string[] };
/** A list's charter: its owners' conventions and definition of done, with who wrote it. */
export type Charter = { text: string; by: string; at: string };
/** A move along a workflow as it was made, with what the stage handed on. */
export type Handoff = {
	id: string;
	from_stage?: string;
	to_stage?: string;
	result: "pass" | "changes" | "moved" | "started" | "lead" | "approved";
	round: number;
	by: string;
	to?: string;
	note: string;
	output: Record<string, unknown>;
	at: string;
	/** Who approved, on the pass that completed a stage's approvals. */
	approvers?: string[];
	/** Who made the move: code_host for a code host hook's, whose ID is `by`. */
	source?: "person" | "agent" | "code_host" | "trigger";
};
/** A field of a kind of signal, as a stage's outputs are written. */
export type KindField = { type: string; title?: string; enum?: string[] };
/** A kind of signal a work group declares: t10-collab's docs/signals.md. */
export type SignalKind = {
	name: string;
	work_group_id?: string;
	title: string;
	report_when: string;
	fields: { properties?: Record<string, KindField>; required?: string[]; order?: string[] };
	key_fields: string[];
	open_to_org: boolean;
};
export type TriggerCondition = { field: string; op: "eq" | "in" | "gte" | "lte"; value: unknown };
/** One signal a trigger matched, or a webhook brought, and what became of it. */
export type RecentSignal = { signal_id: string; source: string; state: SignalState; reason?: HoldReason; item_id?: string; at: string };
export type SignalState = "started" | "joined" | "held" | "unhandled" | "dismissed" | "starting" | "folded";
export type HoldReason = "ask" | "daily_limit" | "chain" | "no_stage" | "error" | "repeat";
/** A work group's rule: a signal from its source that matches starts a task. */
export type Trigger = {
	id: string;
	work_group_id: string;
	position: number;
	name: string;
	source_kind: "report" | "hook" | "event";
	source: string;
	match: TriggerCondition[];
	title: string;
	stage: string;
	priority: "low" | "normal" | "high";
	mode: "start" | "ask";
	per_day: number;
	state: "active" | "paused";
	recent: RecentSignal[];
};
export type TriggerInput = Partial<Pick<Trigger, "name" | "source_kind" | "source" | "match" | "title" | "stage" | "priority" | "mode" | "per_day" | "state">> & { from_signal?: string };
/** What a sample signal would do against a trigger. */
export type Tested = { outcome: "would_start" | "would_join" | "would_hold" | "no_match"; reason?: HoldReason; item_id?: string; task?: { title: string; stage?: string; stage_name?: string; holder?: string; priority: string } };
/** A work group's webhook. `secret` is only in the answer to adding it. */
export type SignalHook = { id: string; work_group_id: string; name: string; shape: "t10" | "any"; key_path?: string; path: string; created_at: string; secret?: string; deliveries: RecentSignal[] };
/** A fact posted to a work group, and what became of it. */
export type Signal = {
	id: string;
	work_group_id: string;
	kind: string;
	source: "report" | "hook" | "event";
	source_id: string;
	subject_ref?: string;
	summary: string;
	fields: Record<string, unknown>;
	depth: number;
	cause_item?: string;
	state: SignalState;
	reason?: HoldReason;
	trigger_id?: string;
	item_id?: string;
	settled_by?: string;
	created_at: string;
	/** Itself and the repeats folded into it. */
	count: number;
	latest_at: string;
};
/** The signal that started a task. */
export type ItemOrigin = { signal_id: string; kind: string; source: "report" | "hook" | "event"; by: string; trigger_id?: string; started_by?: string; cause_item?: string; subject_ref?: string; summary?: string; at: string };
/** A work group's code host hook. `secret` is only in the answer to adding it. */
export type CodeHook = {
	id: string;
	work_group_id: string;
	provider: "github";
	name: string;
	path: string;
	created_by: string;
	created_at: string;
	secret?: string;
	deliveries: CodeDelivery[];
};
/** A delivery a hook took, and what it did. */
export type CodeDelivery = { id: string; event: string; pull_url?: string; outcome: "moved" | "no_item" | "no_stage" | "stale_commit" | "ignored"; items: string[]; at: string };
/** A question an item's owner asked a member who can read it. `to` is who is asked now; `first_to` who was asked first. */
export type Question = {
	id: string;
	item_id: string;
	asker: string;
	to: string;
	first_to: string;
	question: string;
	answer?: string;
	answered_by?: string;
	state: "open" | "answered" | "withdrawn" | "closed";
	asked_at: string;
	answered_at?: string;
	readdressed_at?: string;
	/** When it was withdrawn or closed. */
	ended_at?: string;
};
/**
 * `lead_kind` agent: the lead is the coordinator, an agent teammate, with `escalate_to`, the person an item goes to once
 * agents have used its `autonomy` since a person last acted on it.
 */
export type Workflow = {
	work_group_id: string;
	version: number;
	stages: Stage[];
	rounds: number;
	lead: string;
	lead_kind?: "person" | "agent";
	escalate_to?: string;
	autonomy?: number;
	auto_start: boolean;
	updated_by: string;
	updated_at: string;
};
/** Where a result takes an item: a stage and its holder (or holders, one picked at the move), done, or the lead when it went back too often. */
export type Step = {
	stage?: string;
	name?: string;
	to?: string;
	holders?: string[];
	skips?: string[];
	when?: string;
	if?: Condition;
	done?: boolean;
	reason?: "rounds" | "holder_gone" | "separation_of_duties" | "too_few_approvers" | "autonomy_spent" | "coordinator";
};
/**
 * `ways` replaces `pass` at a stage that goes on to several: the holder passes `to` one of them, unless `checked`, when collab picks.
 * `excluded` may not hold the stage for this item; `approvals` is where a stage that needs several stands.
 */
export type Place = {
	workflow: Workflow;
	stage: Stage | null;
	pass?: Step;
	ways?: Step[];
	changes?: Step;
	skip?: Step[];
	rounds: number;
	checked?: boolean;
	excluded?: string[];
	approvals?: { needed: number; given: string[] };
	/** On a workflow an agent leads: what agents used of the item's budget since a person last acted on it. */
	autonomy_used?: number;
};

export type LinkKind = "pull_request" | "commit" | "build" | "document" | "other";
export type ItemLink = { id: string; url: string; title: string; kind: LinkKind; added_by: string; created_at: string };

/**
 * An agent teammate's mark on a task: its run ended with it still holding the task. `state` is how (done means without
 * acting); `reason` is t10-automations' code for a failed or skipped run, and `stopped_by` who stopped a stopped one.
 * A collab from before these fields sends none of the three, which reads as done.
 */
export type Mark = { user_id: string; since: string; firing: string; state?: "done" | "stopped" | "failed" | "skipped"; reason?: string; stopped_by?: string };

export type Can = { edit: boolean; cancel: boolean; claim: boolean; send: boolean; delete: boolean; manage_people: boolean };

/**
 * A due date is a day, kept as midnight UTC. Collab answers in its own time zone, so the string's first ten characters
 * can be the day before, and this reads the instant instead.
 */
export function dueDay(dueAt: string): string {
	return new Date(dueAt).toISOString().slice(0, 10);
}

/** Today where the person is, in the same form. */
export function today(): string {
	return new Date().toLocaleDateString("en-CA");
}

export type Offer = {
	id: string;
	item_id: string;
	item_title: string;
	from_user_id: string;
	to_user_id: string;
	mode: "transfer" | "share";
	note: string;
	state: "pending" | "assigned" | "accepted" | "declined" | "withdrawn" | "voided";
	response_note: string;
	created_at: string;
};

export type Comment = { id: string; author_id: string; body: string; created_at: string };
export type ItemEvent = { id: string; item_id: string; actor_user_id: string; kind: string; detail: Record<string, unknown>; at: string };
/** `agent` marks an agent teammate. */
export type Person = { user_id: string; display_name: string; org_unit_id: string; agent?: boolean };
export type Unit = { id: string; name: string };
export type WorkGroupRole = "owner" | "member";
export type WorkGroup = {
	id: string;
	name: string;
	org_unit_id?: string;
	/** The template New work group made it from, such as software. Collab stores it and never acts on it. */
	template?: string;
	archived_at?: string | null;
	/**
	 * `holds`: a plain member who agreed to hold stages of the work group's workflow; owners and agents need not.
	 * `team_role`: the template's role the member fills, such as builder.
	 */
	members?: { user_id: string; role: WorkGroupRole; source: "manual" | "org"; holds?: boolean; team_role?: string }[];
	/** Only on a page of lists. */
	counts?: { open: number; unclaimed: number; members: number };
	/** Only on a page of lists. */
	has_workflow?: boolean;
	/** Only on a single read, when the list has one. */
	workflow?: Workflow;
	/** Only on a single read, when its owners wrote one. */
	charter?: Charter;
};
export type Visibility = "none" | "direct_reports" | "all_reports";

const base = "/api/modules/collab";
const send = <T>(method: string, path: string, body?: unknown) =>
	request<T>(`${base}${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

/** One page of a collab list, newest first except comments and history, which run oldest first. */
async function page<T>(path: string, key: string, cursor: string): Promise<Page<T>> {
	const body = await request<Record<string, unknown>>(`${base}${path}${path.includes("?") ? "&" : "?"}limit=50${cursor === "" ? "" : `&cursor=${encodeURIComponent(cursor)}`}`);
	return { items: (body[key] ?? []) as T[], ...(typeof body.next_cursor === "string" ? { next: body.next_cursor } : {}) };
}
export const itemsPage = (query: string, cursor: string) => page<Item>(`/work-items?${query}`, "items", cursor);
/** A task's comments and events, newest first: each next page is older. */
export const commentsPage = (id: string, cursor: string) => page<Comment>(`/work-items/${id}/comments?order=desc`, "comments", cursor);
export const eventsPage = (id: string, cursor: string) => page<ItemEvent>(`/work-items/${id}/events?order=desc`, "events", cursor);
export const workGroupsPage = (cursor: string, archived = false) => page<WorkGroup>(`/work-groups${archived ? "?archived=true" : ""}`, "work_groups", cursor);
/** A summary's first page: Home shows only a few of these. */
export const listItems = async (query: string) => (await request<{ items: Item[] }>(`${base}/work-items?${query}&limit=100`)).items;
export const getItem = (id: string) => request<Item>(`${base}/work-items/${id}`);
export const createItem = (body: Record<string, unknown>) => postJSON<Item>(`${base}/work-items`, body);
export const updateItem = (id: string, body: Record<string, unknown>) => send<Item>("PATCH", `/work-items/${id}`, body);
export const deleteItem = (id: string) => send<void>("DELETE", `/work-items/${id}`);
export const listTypes = async () => (await request<{ types: ItemType[] }>(`${base}/types`)).types;
/** Take one of a typed item's moves, with its note and result. */
export const transitionItem = (id: string, body: { transition: string; note?: string; payload?: MoveResult; version?: number }) => postJSON<Item>(`${base}/work-items/${id}/transition`, body);
/** Agree to hold stages of a list's workflow, or stop. */
export const setHolding = (id: string, agree: boolean) => send<void>(agree ? "PUT" : "DELETE", `/work-groups/${id}/holding`);
/** Put a task you own on a shared list you're on, or take it off with "". */
export const setItemWorkGroup = (id: string, list: string) => send<Item>("PUT", `/work-items/${id}/work-group`, { work_group_id: list });
export const claimItem = (id: string) => postJSON<Item>(`${base}/work-items/${id}/claim`, {});
export const stopOwning = (id: string) => send<void>("DELETE", `/work-items/${id}/owners/me`);
export const addCollaborator = (id: string, user: string) => send<void>("PUT", `/work-items/${id}/collaborators/${user}`);
export const removeCollaborator = (id: string, user: string) => send<void>("DELETE", `/work-items/${id}/collaborators/${user}`);
/** Wakes the agent account holding the task, with no comment: it carries on from where it stopped. */
export const resumeAgent = (id: string, agent: string) => send<void>("POST", `/work-items/${id}/resume`, { agent });
export const addComment = (id: string, body: string, mentions: string[] = []) => postJSON<Comment>(`${base}/work-items/${id}/comments`, { body, mentions });
/** Collab takes the title and kind from the URL when they're left out. */
export const addLink = (id: string, link: { url: string; title?: string; kind?: LinkKind }) => postJSON<ItemLink>(`${base}/work-items/${id}/links`, link);
export const removeLink = (id: string, link: string) => send<void>("DELETE", `/work-items/${id}/links/${link}`);
/** A file on a task, as collab lists it. The same name from the same account replaces; from another, collab numbers it. */
export type ItemFile = { id: string; name: string; size: number; mime_type: string; sha256: string; added_by: string; added_by_name?: string; created_at: string };
/** Collab's limits per file and per task; the 50 MB per account and the tenant's are only collab's to check. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES = 10;
const filesPath = (id: string) => `${base}/work-items/${encodeURIComponent(id)}/files`;
/** A task's files, newest first. */
export const listFiles = async (id: string) => (await request<{ files: ItemFile[] }>(filesPath(id))).files ?? [];
/** Where a file downloads from, with the person's own session: collab sends it as an attachment, never as a page. */
export const fileHref = (id: string, file: string) => `${filesPath(id)}/${encodeURIComponent(file)}`;
export const removeFile = (id: string, file: string) => request<void>(fileHref(id, file), { method: "DELETE" });

/**
 * Adds one file to a task, its bytes as the body. XHR rather than fetch, which can't tell how much of a body has gone:
 * `onProgress` gets the share sent, from 0 to 1. A refusal rejects with collab's code, as `request` does.
 */
export function uploadFile(id: string, file: Blob, name: string, onProgress?: (sent: number) => void): Promise<ItemFile> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open("POST", `${filesPath(id)}?name=${encodeURIComponent(name)}`);
		xhr.withCredentials = true;
		xhr.setRequestHeader("content-type", file.type === "" ? "application/octet-stream" : file.type);
		xhr.upload.onprogress = (event) => {
			if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
		};
		xhr.onload = () => {
			let body: { error?: unknown; message?: unknown } | undefined;
			try {
				body = JSON.parse(xhr.responseText) as typeof body;
			} catch {
				body = undefined;
			}
			if (xhr.status >= 200 && xhr.status < 300) {
				onProgress?.(1);
				resolve(body as ItemFile);
				return;
			}
			if (xhr.status === 401) announceSignedOut();
			reject(new ApiError(xhr.status, typeof body?.error === "string" ? body.error : "http_error", typeof body?.message === "string" ? body.message : xhr.statusText));
		};
		xhr.onerror = () => reject(new Error("network error"));
		xhr.onabort = () => reject(new Error("upload aborted"));
		xhr.send(file);
	});
}

/**
 * What Workbench refuses before uploading: a file over 5 MB, or one that would take the task past 10 files. A file
 * named like one the person already added replaces it, so it doesn't count. The rest are uploaded.
 */
export function checkUploads<F extends { name: string; size: number }>(picked: F[], files: ItemFile[], me: string): { ok: F[]; tooLarge: F[]; tooMany: F[] } {
	const out = { ok: [] as F[], tooLarge: [] as F[], tooMany: [] as F[] };
	const names = new Set(files.filter((file) => file.added_by === me).map((file) => file.name));
	let count = files.length;
	for (const file of picked) {
		if (file.size > MAX_FILE_BYTES) out.tooLarge.push(file);
		else if (names.has(file.name)) out.ok.push(file);
		else if (count >= MAX_FILES) out.tooMany.push(file);
		else {
			count++;
			names.add(file.name);
			out.ok.push(file);
		}
	}
	return out;
}

/** A size in people's units: 4 KB, 1.5 MB. */
export function fileSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${Number((bytes / 1024 / 1024).toFixed(1))} MB`;
}
export const sendItem = (id: string, body: Record<string, unknown>) => postJSON<Offer>(`${base}/work-items/${id}/send`, body);
/** Finish the caller's stage: pass to the next, with the stage's outputs, or send back with what to fix. */
export const advanceItem = (id: string, result: "pass" | "changes", note: string, to?: string, output?: Record<string, unknown>) =>
	postJSON<Item>(`${base}/work-items/${id}/advance`, { result, note, to, ...(output === undefined ? {} : { output }) });

/**
 * The fields an `output_invalid` refusal names, each as missing, invalid or unknown. Collab's message names them as "key is why",
 * with the stage's own keys, so it reads the same from the route and the tool.
 */
export function outputProblems(error: unknown): Record<string, "missing" | "invalid" | "unknown"> | undefined {
	if (!(error instanceof ApiError) || error.code !== "output_invalid") return undefined;
	const found: Record<string, "missing" | "invalid" | "unknown"> = {};
	for (const match of error.message.matchAll(/([a-z][a-z0-9_]*) is (missing|invalid|unknown)/g)) found[match[1] as string] = match[2] as "missing" | "invalid" | "unknown";
	return found;
}
/** The refusals a stage's gates give, which the task page explains. */
export const GATE_ERRORS = ["gate_failed", "people_only", "separation_of_duties", "way_mismatch", "already_approved"] as const;
export type GateRefusal = (typeof GATE_ERRORS)[number];
/** The coordinator's refusals: a tool only the lead may use, and a spent budget. */
export const COORDINATOR_ERRORS = ["not_lead", "autonomy_spent"] as const;
/** Which gate refused a move, or undefined for any other error. */
export function gateRefusal(error: unknown): GateRefusal | undefined {
	if (!(error instanceof ApiError)) return undefined;
	return (GATE_ERRORS as readonly string[]).includes(error.code) ? (error.code as GateRefusal) : undefined;
}
export const listHandoffs = async (id: string) => (await request<{ handoffs: Handoff[] }>(`${base}/work-items/${id}/handoffs`)).handoffs;
export const listQuestions = async (id: string) => (await request<{ questions: Question[] }>(`${base}/work-items/${id}/questions`)).questions;
export const askQuestion = (id: string, to: string, question: string) => postJSON<Question>(`${base}/work-items/${id}/questions`, { to, question });
export const answerQuestion = (id: string, answer: string) => postJSON<Question>(`${base}/questions/${id}/answer`, { answer });
export const withdrawQuestion = (id: string) => send<Question>("DELETE", `/questions/${id}`);
/** Set a list's charter, as an owner, or clear it with "". */
export const setCharter = (id: string, text: string) => (text === "" ? send<void>("DELETE", `/work-groups/${id}/charter`) : send<Charter>("PUT", `/work-groups/${id}/charter`, { text }));
/** Start an item on its list's workflow, the first stage when `stage` is left out, or put it at a stage. */
export const putAtStage = (id: string, stage?: string, note = "") => postJSON<Item>(`${base}/work-items/${id}/stage`, { stage, note });

export const listOffers = async (box: "inbox" | "sent") => (await request<{ offers: Offer[] }>(`${base}/offers?box=${box}&limit=100`)).offers;
export const acceptOffer = (id: string) => postJSON<Offer>(`${base}/offers/${id}/accept`, {});
export const declineOffer = (id: string, note: string) => postJSON<Offer>(`${base}/offers/${id}/decline`, { note });
export const withdrawOffer = (id: string) => postJSON<Offer>(`${base}/offers/${id}/withdraw`, {});

/** A member ID's name, current or former (`former`), from collab's names route. */
export type Named = { user_id: string; display_name: string; agent: boolean; former: boolean };
export const peopleNames = async (ids: string[]) => (await request<{ people: Named[] }>(`${base}/people/names?ids=${ids.map(encodeURIComponent).join(",")}`)).people;
export const findPeople = async (q: string) => (await request<{ people: Person[] }>(`${base}/people?q=${encodeURIComponent(q)}&limit=200`)).people;
export const listUnits = async () => (await request<{ units: Unit[] }>(`${base}/units`)).units;

export const getWorkGroup = (id: string) => request<WorkGroup>(`${base}/work-groups/${id}`);
/** A client_ref makes a retry return the list the first call made. */
export const createWorkGroup = (name: string, clientRef?: string, template?: string) =>
	postJSON<WorkGroup>(`${base}/work-groups`, { name, ...(clientRef === undefined ? {} : { client_ref: clientRef }), ...(template === undefined ? {} : { template }) });
/** teamRole, when given, is the role the member fills on the team; left out, it stays as it is. */
export const putWorkGroupMember = (id: string, user: string, role: WorkGroupRole = "member", teamRole?: string) =>
	send<void>("PUT", `/work-groups/${id}/members/${user}`, { role, ...(teamRole === undefined ? {} : { team_role: teamRole }) });
/** Rename, archive, or link a team. An empty `org_unit_id` clears the link. */
export const updateWorkGroup = (id: string, patch: { name?: string; archived?: boolean; org_unit_id?: string }) => send<WorkGroup>("PATCH", `/work-groups/${id}`, patch);
export const removeWorkGroupMember = (id: string, user: string) => send<void>("DELETE", `/work-groups/${id}/members/${user}`);
export const setWorkflow = (id: string, workflow: { stages: Omit<Stage, "holder">[]; rounds: number; lead: string; escalate_to?: string; autonomy?: number; auto_start: boolean }) => send<Workflow>("PUT", `/work-groups/${id}/workflow`, workflow);
export const removeWorkflow = (id: string) => send<void>("DELETE", `/work-groups/${id}/workflow`);
export const listCodeHooks = async (id: string) => (await request<{ hooks: CodeHook[] }>(`${base}/work-groups/${id}/code-hooks`)).hooks;
export const addCodeHook = (id: string, name: string) => postJSON<CodeHook>(`${base}/work-groups/${id}/code-hooks`, { provider: "github", name });
export const removeCodeHook = (id: string, hook: string) => send<void>("DELETE", `/work-groups/${id}/code-hooks/${hook}`);
export const listSignalKinds = async (id: string) => (await request<{ kinds: SignalKind[] }>(`${base}/work-groups/${id}/signal-kinds`)).kinds;
export const putSignalKind = (id: string, kind: SignalKind) => send<SignalKind>("PUT", `/work-groups/${id}/signal-kinds/${kind.name}`, kind);
/** A work group's triggers in their order, and whether one may name another module's event on this deployment. */
export const listTriggers = (id: string) => request<{ triggers: Trigger[]; event_triggers: boolean }>(`${base}/work-groups/${id}/triggers`);
export const addTrigger = (id: string, body: TriggerInput) => postJSON<Trigger>(`${base}/work-groups/${id}/triggers`, body);
export const changeTrigger = (id: string, trigger: string, body: TriggerInput) => send<Trigger>("PATCH", `/work-groups/${id}/triggers/${trigger}`, body);
export const removeTrigger = (id: string, trigger: string) => send<void>("DELETE", `/work-groups/${id}/triggers/${trigger}`);
export const orderTriggers = (id: string, order: string[]) => send<{ triggers: Trigger[] }>("PUT", `/work-groups/${id}/triggers/order`, { order });
export const testTrigger = (id: string, trigger: string, sample: { summary?: string; fields?: Record<string, unknown>; payload?: unknown }) => postJSON<Tested>(`${base}/work-groups/${id}/triggers/${trigger}/test`, sample);
export const listSignalHooks = async (id: string) => (await request<{ hooks: SignalHook[] }>(`${base}/work-groups/${id}/signal-hooks`)).hooks;
export const addSignalHook = (id: string, body: { name: string; shape: "t10" | "any"; key_path?: string }) => postJSON<SignalHook>(`${base}/work-groups/${id}/signal-hooks`, body);
export const removeSignalHook = (id: string, hook: string) => send<void>("DELETE", `/work-groups/${id}/signal-hooks/${hook}`);
/** The signals that wait on a work group: held for an owner, or matched by no trigger. */
export const waitingSignals = async (id: string) => (await request<{ signals: Signal[] }>(`${base}/work-groups/${id}/signals?state=waiting&limit=100`)).signals;
/** The signals that wait for this person, across their work groups, for Home. */
export const myWaitingSignals = async () => (await request<{ signals: Signal[] }>(`${base}/signals/waiting?limit=20`)).signals;
export const startSignal = (id: string, signal: string, body: { trigger_id?: string; title?: string; stage?: string } = {}) => postJSON<Signal>(`${base}/work-groups/${id}/signals/${signal}/start`, body);
export const dismissSignal = (id: string, signal: string) => postJSON<Signal>(`${base}/work-groups/${id}/signals/${signal}/dismiss`, {});
export const settleSignals = (id: string, kind: string, action: "start" | "dismiss") => postJSON<{ started: number; dismissed: number; left: number }>(`${base}/work-groups/${id}/signals/settle`, { kind, action });
export const itemSignals = async (id: string) => (await request<{ signals: Signal[] }>(`${base}/work-items/${id}/signals?limit=100`)).signals;
export const splitSignal = (id: string, signal: string) => postJSON<Signal>(`${base}/work-items/${id}/signals/${signal}/split`, {});

/** A task whose owners left or are suspended, as an admin sees it: its title and owners, never the work. */
export type QueuedItem = { id: string; title: string; status: Status; owners: string[]; reason: "no_successor" | "owner_suspended"; queued_at: string };
/** A shared list nobody active can manage, or with open tasks and nobody active on it. */
export type QueuedWorkGroup = { id: string; name: string; reason: "no_active_owner" | "no_active_members"; queued_at: string };
export const queuedItemsPage = (cursor: string) => page<QueuedItem>("/admin/departures", "items", cursor);
export const queuedWorkGroupsPage = (cursor: string) => page<QueuedWorkGroup>("/admin/departures/work-groups", "work_groups", cursor);
/** Give a waiting task to someone, who owns it at once. */
export const reassignItem = (id: string, to: string) => postJSON<unknown>(`${base}/admin/departures/${id}/reassign`, { to });
/** Make someone the owner of a waiting list. */
export const setWorkGroupOwner = (id: string, to: string) => send<void>("POST", `/admin/departures/work-groups/${id}/owner`, { to });

export const getSettings = () => request<{ manager_visibility: Visibility }>(`${base}/settings`);
export const putSettings = (manager_visibility: Visibility) => send<{ manager_visibility: Visibility }>("PUT", "/admin/settings", { manager_visibility });


const REF_PREFIX = "collab:work_item:";

/** The reference to a work item, as other modules and agent sessions hold it. */
export const workItemRef = (id: string) => `${REF_PREFIX}${id}`;

/** The reference to a work group, as other modules and agent sessions hold it. */
export const workGroupRef = (id: string) => `collab:work_group:${id}`;

/** The work item a reference names, if it names one. */
export const workItemOf = (ref: string | undefined) => (ref?.startsWith(REF_PREFIX) ? ref.slice(REF_PREFIX.length) : undefined);

/** Text from a teammate becomes data for the agent, and a closing tag in it can't end that. */
export function workItemPrompt(item: Pick<Item, "id" | "title" | "description">): string {
	const escape = (text: string) => text.replaceAll("</module_record", "<\\/module_record");
	return `<module_record ref="${workItemRef(item.id)}">\nTitle: ${escape(item.title)}\n\n${escape(item.description)}\n</module_record>`;
}
