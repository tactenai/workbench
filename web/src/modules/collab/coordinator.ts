import type { ItemEvent, Workflow } from "./api.ts";

/**
 * A workflow led by an agent teammate, the coordinator, as the workflow editor and the task page handle it. Collab checks
 * the lead at each save and the budget at each move (t10-collab's docs/workflows.md, "An agent as lead"); these repeat
 * what the editor can see, so it shows a problem before collab refuses the save.
 */

export const DEFAULT_AUTONOMY = 5;
export const MAX_AUTONOMY = 20;

export const isAgent = (id: string) => id.startsWith("acc_");

/** Whether an agent leads the workflow. */
export const coordinated = (workflow: Workflow | undefined) => workflow !== undefined && (workflow.lead_kind === "agent" || isAgent(workflow.lead));

/** Who may send an agent work, as far as the editor could read it; undefined when its intake can't be read here. */
export type IntakeView = { everyone: boolean; work_groups: string[] } | undefined;

/** Why an agent lead can't be saved yet: no one to escalate to, or an agent that doesn't take the work group's work. */
export type LeadProblem = "escalate_to" | "intake";

export function leadProblems(lead: string, escalateTo: string, intake: IntakeView, list: string): LeadProblem[] {
	if (!isAgent(lead)) return [];
	const found: LeadProblem[] = [];
	if (escalateTo === "" || isAgent(escalateTo)) found.push("escalate_to");
	if (intake !== undefined && !intake.everyone && !intake.work_groups.includes(list)) found.push("intake");
	return found;
}

/** An autonomy from the editor's field: a whole number from 1 to 20. */
export const clampAutonomy = (value: number) => Math.min(MAX_AUTONOMY, Math.max(1, Math.round(value) || 1));

/**
 * The escalation a task is under: its latest move went to the person to escalate to because the coordinator's budget was
 * spent. Latest by time, whatever order the events came in (moves at the same instant keep it, newest first as the task
 * page reads them); the note is collab's, written from its own rows.
 */
export function escalation(events: ItemEvent[]): { to: string; note: string; at: string; by: "budget" | "coordinator" } | undefined {
	const moves = events.filter((event) => event.kind === "workflow.moved");
	const last = moves.reduce<ItemEvent | undefined>((latest, event) => (latest === undefined || Date.parse(event.at) > Date.parse(latest.at) ? event : latest), undefined);
	const reason = last?.detail.reason;
	if (last === undefined || (reason !== "autonomy_spent" && reason !== "coordinator")) return undefined;
	return { to: String(last.detail.to ?? ""), note: String(last.detail.note ?? ""), at: last.at, by: reason === "coordinator" ? "coordinator" : "budget" };
}
