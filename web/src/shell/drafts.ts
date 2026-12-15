/**
 * What agents did for the person through every module's ontology (the workspace's contracts/ontology), in one place:
 * drafts to confirm, and actions an agent already took, with Undo while they can be undone. Plain functions over the web kit's client,
 * so they're tested without a browser; Drafts.tsx draws them.
 */
import { ApiError } from "../kit/api.ts";
import type { Descriptor, Done as DoneEntry, OntologyClient, Proposal, ProposalGroup, ResolvedObject } from "../kit/ontology.ts";

export interface Draft {
	module: string;
	descriptor: Descriptor;
	proposal: Proposal;
	/** The record it acts on, when that resolved; absent for a create, or a record the person can't read now. */
	resolved?: ResolvedObject;
}

/**
 * An action an agent took for the person. `entry.undo_id` is there while it can still be undone: from a module that
 * lists auto_apply, its GET /v1/done says so; from one that doesn't, only its undoable actions are known, from GET /v1/undo.
 */
export interface Done {
	module: string;
	descriptor: Descriptor;
	entry: DoneEntry;
	resolved?: ResolvedObject;
}

export interface Drafts {
	/** Newest first. */
	drafts: Draft[];
	/** What agents did for the person, newest first. What they did themselves isn't here. */
	done: Done[];
	/** Modules that list the ontology but didn't answer, so the person knows some drafts may be missing. */
	failed: string[];
}

/**
 * Loads each module that lists `ontology`: its drafts, what agents did (all of it from a module that lists auto_apply,
 * only what can still be undone from one that doesn't, and never what the person undid), and the records they're about. A module that fails is named, not fatal. With `object`, only those about that record.
 */
export async function loadDrafts(client: OntologyClient, object?: string): Promise<Drafts> {
	const loaded = await client.load();
	const failed = [...loaded.unavailable];
	const drafts: Draft[] = [];
	const done: Done[] = [];
	const about = (ref?: string) => object === undefined || ref === object;
	const autoApply = new Set(loaded.autoApply);
	const doneOf = async (module: string): Promise<DoneEntry[]> => {
		if (autoApply.has(module)) return client.done(module);
		return (await client.undos(module))
			.filter((undo) => undo.agent)
			.map((undo) => ({ id: undo.id, action: undo.action, object: undo.object, agent: undo.agent ?? "", created_at: undo.created_at, undo_id: undo.id, undo_expires_at: undo.expires_at }));
	};
	for (const [module, descriptor] of Object.entries(loaded.descriptors).sort(([a], [b]) => a.localeCompare(b))) {
		try {
			const [proposals, entries] = await Promise.all([client.proposals(module), doneOf(module)]);
			for (const proposal of proposals) if (about(proposal.object)) drafts.push({ module, descriptor, proposal });
			// What the person undid is gone from their screen, though the module keeps it in its list with undone_at.
			for (const entry of entries) if (about(entry.object) && entry.undone_at === undefined) done.push({ module, descriptor, entry });
		} catch {
			failed.push(module);
		}
	}
	drafts.sort((a, b) => Date.parse(b.proposal.created_at) - Date.parse(a.proposal.created_at));
	done.sort((a, b) => Date.parse(b.entry.created_at) - Date.parse(a.entry.created_at));
	const refs = [...new Set([...drafts.map((d) => d.proposal.object), ...done.map((d) => d.entry.object)].filter((ref): ref is string => ref !== undefined))];
	if (refs.length > 0) {
		try {
			const resolved = new Map((await client.resolve(refs)).objects.map((found) => [found.ref, found]));
			for (const draft of drafts) if (draft.proposal.object) draft.resolved = resolved.get(draft.proposal.object);
			for (const item of done) if (item.entry.object) item.resolved = resolved.get(item.entry.object);
		} catch {
			// Each still shows its reference.
		}
	}
	return { drafts, done, failed: failed.sort() };
}

/** Whether an entry can still be undone now: it has an undo ID, and its time hasn't run out. */
export function undoable(entry: DoneEntry, now = Date.now()): boolean {
	return entry.undo_id !== undefined && (entry.undo_expires_at === undefined || Date.parse(entry.undo_expires_at) > now);
}

/** What undoing did: it's undone (or already was, or its time ran out, so it's gone either way), or the module refused. */
export type Undone = { done: true } | { done: false; conflict: true };

/**
 * Undoes what an agent did, as the person. A later change that depends on it (in collab: someone else is on the task)
 * is undo_conflict, and the card says so. One already undone, or past its time, has left the list, so it's done here.
 */
export async function undoDone(client: OntologyClient, item: Done): Promise<Undone> {
	if (item.entry.undo_id === undefined) return { done: true };
	try {
		await client.undo(item.module, item.entry.undo_id);
		return { done: true };
	} catch (error) {
		if (!(error instanceof ApiError)) throw error;
		if (error.code === "undo_conflict") return { done: false, conflict: true };
		if (error.code === "undone" || error.code === "undo_expired") return { done: true };
		throw error;
	}
}

/** What confirming did: it's done, or the record changed since the draft, with the revision to confirm it anyway. */
export type Confirmed = { done: true } | { done: false; stale: true; revision: number };

/**
 * Confirms a draft as the person. When its record changed since it was drafted, the module refuses with stale_revision;
 * this answers the record's current revision, which `revision` takes to confirm it anyway.
 */
export async function confirmDraft(client: OntologyClient, draft: Draft, revision?: number): Promise<Confirmed> {
	try {
		await client.confirm(draft.module, draft.proposal.id, revision === undefined ? {} : { revision });
		return { done: true };
	} catch (error) {
		if (!(error instanceof ApiError) || error.code !== "stale_revision" || !draft.proposal.object) throw error;
		const current = await client.get(draft.proposal.object);
		return { done: false, stale: true, revision: current.revision };
	}
}

/** The ID in a person reference, auth:user:<id>, or undefined for any other value. */
export function personID(value: unknown): string | undefined {
	return typeof value === "string" && value.startsWith("auth:user:") ? value.slice("auth:user:".length) : undefined;
}

/** A batch of drafts an agent made in one call, which Home shows as one card. */
export interface DraftGroup {
	module: string;
	descriptor: Descriptor;
	group: ProposalGroup;
	/** Oldest first, the order Confirm all applies them in. */
	drafts: Draft[];
}

/**
 * Drafts with each module's groups gathered into one entry, placed where the group's newest draft would be; drafts
 * made alone stay as they are. The order of `drafts` (newest first) is kept otherwise.
 */
export function groupDrafts(drafts: Draft[]): (Draft | DraftGroup)[] {
	const out: (Draft | DraftGroup)[] = [];
	const groups = new Map<string, DraftGroup>();
	for (const draft of drafts) {
		const group = draft.proposal.group;
		if (group === undefined) {
			out.push(draft);
			continue;
		}
		const key = `${draft.module}:${group.id}`;
		const found = groups.get(key);
		if (found) {
			found.drafts.unshift(draft);
			continue;
		}
		const entry: DraftGroup = { module: draft.module, descriptor: draft.descriptor, group, drafts: [draft] };
		groups.set(key, entry);
		out.push(entry);
	}
	return out;
}

export function isGroup(entry: Draft | DraftGroup): entry is DraftGroup {
	return "group" in entry && "drafts" in entry;
}

/** Why a draft Confirm all left open: its record changed since (stale), or another refusal by its code. */
export type Refusal = { stale: true; revision?: number } | { stale: false; code: string };

/**
 * Confirms a group's open drafts, as the person. It isn't all or nothing: the module applies each it can and keeps the
 * others open, which this answers by proposal ID with why.
 */
export async function confirmGroup(client: OntologyClient, group: DraftGroup): Promise<Record<string, Refusal>> {
	const refused: Record<string, Refusal> = {};
	for (const result of await client.confirmGroup(group.module, group.group.id)) {
		if (result.error === undefined) continue;
		refused[result.proposal] = result.error.code === "stale_revision" ? { stale: true, revision: result.error.revision } : { stale: false, code: result.error.code };
	}
	return refused;
}
