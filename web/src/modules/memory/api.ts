import { postJSON, request } from "../../lib/api.ts";

/** t10-memory through Workbench's module proxy (its docs/api.md). Every call carries the person's own token. */
export const root = "/api/modules/memory";

export type Scope = "person" | "team" | "org";
export type Kind = "preference" | "fact" | "convention" | "decision" | "term";
export type State = "suggested" | "active" | "rejected" | "retired" | "forgotten";

export const KINDS: Kind[] = ["preference", "fact", "convention", "decision", "term"];

export type MemoryRecord = {
	id: string;
	scope: Scope;
	/** The owner (a person or an agent account), a group reference such as `collab:work_group:wg_1`, or empty for the org. */
	scope_ref: string;
	team_name?: string;
	kind: Kind;
	text: string;
	pinned: boolean;
	state: State;
	expired?: boolean;
	expires_at?: string;
	source: "settings" | "conversation" | "shared";
	source_session?: string;
	source_turn?: string;
	source_agent?: string;
	from?: string;
	author: string;
	author_kind?: "person" | "agent";
	reviewed_by?: string;
	reviewed_at?: string;
	revision: number;
	created_at: string;
	updated_at: string;
};

/** A suggestion waiting for the caller; `for` is the agent account a personal one is for. */
export type Suggestion = MemoryRecord & { for?: string };

export type PersonSettings = { use_memory: boolean; save_memory: boolean };

/** What any member is told: which scopes the tenant uses, and whether they curate the org's memory or administer it. */
export type TenantView = { person_on: boolean; team_on: boolean; org_on: boolean; curator: boolean; admin: boolean };

export type Limits = { person_active: number; person_pinned: number; team_active: number; team_pinned: number; org_active: number; org_pinned: number };

export type TenantSettings = {
	person_on: boolean;
	team_on: boolean;
	org_on: boolean;
	limits: Limits;
	budget_bytes: number;
	auto_apply_personal: boolean;
	personal_retention_days?: number;
};

/** Records by scope, then by state: numbers, never text. */
export type Counts = Record<Scope, Partial<Record<State, number>>>;

export type NewRecord = { scope: Scope; team?: string; kind?: Kind; text: string; pinned?: boolean; expires_at?: string };
export type Change = { revision: number; text?: string; kind?: Kind; pinned?: boolean; expires_at?: string | null };
export type Verb = "forget" | "retire" | "restore" | "accept" | "reject" | "withdraw";

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Which records to list: a person's own (or an agent account's with `owner`), a team's, or the org's. */
export type Listing = { scope: "person"; owner?: string } | { scope: "team"; team: string } | { scope: "org" };

export function listMemory(listing: Listing, states: State[]): Promise<MemoryRecord[]> {
	const query = new URLSearchParams({ scope: listing.scope });
	if (listing.scope === "team") query.set("team", listing.team);
	if (listing.scope === "person" && listing.owner !== undefined) query.set("owner", listing.owner);
	if (states.length > 0) query.set("state", states.join(","));
	return request<{ records: MemoryRecord[] }>(`${root}/v1/memory?${query}`).then((body) => body.records ?? []);
}

export const getRecord = (id: string) => request<MemoryRecord>(`${root}/v1/memory/${encodeURIComponent(id)}`);
export const addRecord = (record: NewRecord) => postJSON<MemoryRecord>(`${root}/v1/memory`, { ...record, request_id: crypto.randomUUID() });
export const changeRecord = (id: string, change: Change) => request<MemoryRecord>(`${root}/v1/memory/${encodeURIComponent(id)}`, json("PATCH", change));
export const act = (id: string, verb: Verb) => postJSON<MemoryRecord | undefined>(`${root}/v1/memory/${encodeURIComponent(id)}/${verb}`, {});

export const listSuggestions = () => request<{ suggestions: Suggestion[]; count: number }>(`${root}/v1/suggestions`);
export const myTeams = () => request<{ teams: { ref: string; name: string; role: string }[] }>(`${root}/v1/me/teams`).then((body) => body.teams ?? []);

export const getMySettings = () => request<PersonSettings>(`${root}/v1/me/memory-settings`);
export const putMySettings = (change: Partial<PersonSettings>) => request<PersonSettings>(`${root}/v1/me/memory-settings`, json("PUT", change));
export const exportMine = () => request<unknown>(`${root}/v1/me/memory/export`);
export const deleteAllMine = () => postJSON<{ forgotten: number }>(`${root}/v1/me/memory/delete-all`, {});

export const getTenantView = () => request<TenantView>(`${root}/v1/settings`);
export const getTenantSettings = () => request<TenantSettings>(`${root}/v1/admin/settings`);
export const putTenantSettings = (settings: TenantSettings) => request<TenantSettings>(`${root}/v1/admin/settings`, json("PUT", settings));
export const getCounts = () => request<{ counts: Counts }>(`${root}/v1/admin/memory-counts`).then((body) => body.counts);
