import { postJSON, request } from "../../lib/api.ts";

export type AutomationState = "active" | "paused" | "failing" | "revoked";

/** A person's reusable task, scheduled or on demand. */
export type Automation = {
	id: string;
	name: string;
	agent: string;
	instruction: string;
	cron: string;
	timezone: string;
	state: AutomationState;
	next_fire_at: string | null;
	failures: number;
	runs_per_day: number;
};

/** One run of an automation. `problem` is the service's own words, never the agent's. */
export type Firing = {
	id: string;
	scheduled_for: string;
	/** waiting_environment: its work item's environment is queued or starting. */
	state: "claimed" | "waiting_environment" | "running" | "done" | "failed" | "skipped" | "stopped";
	session_id?: string;
	problem?: string;
	/** Who stopped a stopped one. */
	stopped_by?: string;
	finished_at: string | null;
};

/** A firing's state, as its owner reads it. */
export const FIRING_LABELS: Record<Firing["state"], string> = { claimed: "Waiting", waiting_environment: "Waiting for its environment", running: "Running", done: "Done", failed: "Failed", skipped: "Skipped", stopped: "Stopped" };

/**
 * A run an agent teammate's automation made for one record, such as a task. `cause_firing` is the run that handed the
 * record on, when an agent's did, so the runs read as a chain.
 */
export type RecordRun = Firing & {
	automation_name: string;
	principal: string;
	event?: { kind?: string; actor?: string };
	hops?: number;
	cause_firing?: string;
};

export type Draft = { name: string; agent: string; instruction: string; cron: string; timezone: string; runs_per_day?: number };

const base = "/api/modules/automations";
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const listAutomations = () => request<{ automations: Automation[] }>(`${base}/automations`).then((body) => body.automations);
export const getAutomation = (id: string) => request<{ automation: Automation; firings: Firing[] }>(`${base}/automations/${encodeURIComponent(id)}`);
export const createAutomation = (draft: Draft) => postJSON<Automation>(`${base}/automations`, draft);
export const updateAutomation = (id: string, change: Partial<Omit<Draft, "agent">> & { state?: "active" | "paused" }) =>
	request<Automation>(`${base}/automations/${encodeURIComponent(id)}`, json("PATCH", change));
export const deleteAutomation = (id: string) => request<void>(`${base}/automations/${encodeURIComponent(id)}`, { method: "DELETE" });
/** A record's teammate runs, newest first: every one for a tenant admin, and for anyone else those whose notices reach them. */
export const recordRuns = (ref: string) => request<{ firings: RecordRun[] }>(`${base}/firings?ref=${encodeURIComponent(ref)}`).then((body) => body.firings);
/**
 * Stops an agent teammate's run while it waits or goes, for a tenant admin or the person its notices reach. A run in t10
 * ends within seconds; a runner's when it next checks in, within 30 seconds, and its calls are refused meanwhile.
 */
export const stopFiring = (id: string) => postJSON<Firing>(`${base}/firings/${encodeURIComponent(id)}/stop`, {});
export const runAutomation = (id: string) => postJSON<Firing>(`${base}/automations/${encodeURIComponent(id)}/run`, {});

/** Days of the week as cron numbers, Monday first. */
export const DAYS = [1, 2, 3, 4, 5, 6, 0] as const;

/** A time of day on chosen days, which is all the form writes. Anything else shows as written. */
export type Simple = { hour: number; minute: number; days: number[] };

export function toCron({ hour, minute, days }: Simple): string {
	const sorted = [...days].sort((a, b) => a - b);
	const field = sorted.length === 7 ? "*" : sorted.join(",") === "1,2,3,4,5" ? "1-5" : sorted.join(",");
	return `${minute} ${hour} * * ${field}`;
}

export function fromCron(cron: string): Simple | undefined {
	const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6](?:,[0-6])*)$/.exec(cron.trim());
	if (match === null) return undefined;
	if (Number(match[1]) > 59 || Number(match[2]) > 23) return undefined;
	const field = match[3]!;
	const days = field === "*" ? [...DAYS] : field === "1-5" ? [1, 2, 3, 4, 5] : field.split(",").map(Number);
	if (new Set(days).size !== days.length) return undefined;
	return { minute: Number(match[1]), hour: Number(match[2]), days };
}
