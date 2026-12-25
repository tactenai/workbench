import type { Connector, DiscoveredTool } from "../../connectors/api.ts";
import type { Hook, HookPoint } from "./api.ts";

/**
 * A tenant's checks as the editor works with them. Control decides what publishes (its docs/tenant-hooks.md); these say
 * the same beforehand, so the form offers only what can work.
 */

export const MAX_CHECKS = 5;
export const CHECK_POINTS: HookPoint[] = ["before_tool_call", "before_prompt", "on_final_answer"];
export const DEFAULT_WAIT_MS = 1500;

/** Why a connector can't serve an agent's checks, as text to translate, or undefined when it can. */
export function connectorProblem(connector: Connector, agent: string): string | undefined {
	if (connector.state !== "published" || connector.live === null) return "not published";
	if (connector.live.auth.kind === "oauth_user") return "each person signs in to it";
	if (!connector.live.agents.includes(agent)) return "not assigned to this agent";
	return undefined;
}

/** Why a published tool can't be a check. */
export const toolProblem = (tool: DiscoveredTool): string | undefined => (tool.annotations?.readOnlyHint === true ? undefined : "doesn't say it only reads");

/** A new check at a point, with a name no other has. The others' failure choice is left for the admin to make. */
export function newCheck(on: HookPoint, existing: readonly Hook[]): Hook {
	let n = existing.length + 1;
	while (existing.some((hook) => hook.id === `check-${n}`)) n++;
	return { id: `check-${n}`, on, connector: "", tool: "", ...(on === "before_tool_call" ? { match: [], onFailure: "block" as const } : {}) };
}

/** Moves one check up or down. The order matters: each sees what the one before it changed. */
export function move(hooks: readonly Hook[], index: number, by: -1 | 1): Hook[] {
	const out = [...hooks];
	const to = index + by;
	if (to < 0 || to >= out.length) return out;
	[out[index], out[to]] = [out[to]!, out[index]!];
	return out;
}

const lines = (values: readonly string[] | undefined) => [...new Set((values ?? []).map((value) => value.trim()).filter((value) => value !== ""))];

/** Checks without blank lines or empty parts, and only the fields their point has. */
export function tidyChecks(hooks: readonly Hook[]): Hook[] {
	return hooks.map((hook) => {
		const { id, on, connector, tool, timeoutMs, onFailure } = hook;
		const out: Hook = { id, on, connector, tool };
		if (on === "before_tool_call") {
			out.match = lines(hook.match);
			const only = lines(hook.arguments);
			if (only.length > 0) out.arguments = only;
		}
		if (timeoutMs !== undefined && timeoutMs !== DEFAULT_WAIT_MS) out.timeoutMs = timeoutMs;
		if (onFailure !== undefined) out.onFailure = onFailure;
		if (on === "before_prompt" && hook.inCalls === true) out.inCalls = true;
		if (on === "on_final_answer" && hook.hold === true) {
			out.hold = true;
			if (hook.inCalls !== undefined) out.inCalls = hook.inCalls;
		}
		return out;
	});
}
