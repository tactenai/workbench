import { ApiError, postJSON, request } from "../../lib/api.ts";

/**
 * Environments: a work item's machine for a stage that names a class, such as macos-xcode, leased by t10-sandbox and
 * used by every teammate on the item (the workspace's OpenSpec change add-runtime-environments). The classes come from
 * t10-sandbox through the module proxy; an item's environments, and releasing one, go through t10-collab, which knows
 * who holds the item.
 */

/** A class the deployment offers, with how many connected hosts can run it now. */
export type EnvironmentClass = { name: string; system: "macos" | "linux" | string; browser?: boolean; hosts: number };

export type EnvironmentState = "queued" | "starting" | "ready" | "stopped" | "released" | "lost" | "unplaced";

/** One of an item's environments, as t10-sandbox holds it. */
export type Environment = {
	lease: string;
	class: string;
	state: EnvironmentState;
	host?: string;
	/** Its place in its class's queue, while queued. */
	position?: number;
	created: string;
	last_used?: string;
	ends_at?: string;
	ended_reason?: string;
};

/** The deployment's classes; none where t10-sandbox isn't a module here. */
export async function environmentClasses(): Promise<EnvironmentClass[]> {
	try {
		return (await request<{ classes: EnvironmentClass[] }>("/api/modules/sandbox/environments/classes")).classes ?? [];
	} catch (error) {
		if (error instanceof ApiError && error.status === 404) return [];
		throw error;
	}
}

const itemPath = (item: string) => `/api/modules/collab/work-items/${encodeURIComponent(item)}/environments`;

export const itemEnvironments = (item: string) => request<{ environments: Environment[] }>(itemPath(item)).then((body) => body.environments ?? []);

export const releaseEnvironment = (item: string, lease: string) => postJSON<{ lease: string; released_by: string }>(`${itemPath(item)}/${encodeURIComponent(lease)}/release`, {});

/** Whether a lease still holds a machine or a place in the queue; the rest are only history. */
export const live = (state: EnvironmentState) => state === "queued" || state === "starting" || state === "ready" || state === "stopped";

/** Labels, keyed by state, for t(). */
export const ENVIRONMENT_STATES: Record<EnvironmentState, string> = {
	queued: "Waiting for a machine",
	starting: "Starting",
	ready: "Ready",
	stopped: "Paused while idle",
	released: "Released",
	lost: "Lost with its machine",
	unplaced: "No machine could take it",
};

/** A stage's class that the deployment doesn't offer, as the editor shows it before collab refuses the save. */
export const unofferedClass = (environment: string, classes: EnvironmentClass[] | undefined) =>
	environment !== "" && classes !== undefined && !classes.some((each) => each.name === environment);
