/** What collab's event kinds mean to a reader. A kind not listed here shows as sent. */
const EVENTS: Record<string, string> = {
	"item.created": "Created the task",
	"item.updated": "Updated the task",
	"item.deleted": "Deleted the task",
	"item.claimed": "Claimed the task",
	"item.queued": "Waiting for a new owner",
	"item.reassigned": "Reassigned the task",
	"owner.left": "An owner left",
	"owner.departed": "An owner left the tenant",
	"offer.sent": "Sent an offer",
	"offer.assigned": "Assigned the task",
	"offer.accepted": "Accepted the offer",
	"offer.declined": "Declined the offer",
	"offer.withdrawn": "Withdrew the offer",
	"collaborator.added": "Added a collaborator",
	"collaborator.removed": "Removed a collaborator",
	"comment.added": "Added a comment",
	"link.added": "Added a link",
	"link.removed": "Removed a link",
	"file.added": "Added a file",
	"file.replaced": "Replaced a file",
	"file.removed": "Removed a file",
	"work_group.created": "Created a work group",
	"work_group.linked": "Linked a work group to a unit",
	"work_group.member_set": "Changed a work group's members",
	"work_group.member_removed": "Removed a work group member",
	"work_group.unit_deleted": "A linked unit was deleted",
	"work_group.members_departed": "Members left the tenant",
	"work_group.owner_assigned": "Gave the work group a new owner",
	"settings.changed": "Changed task visibility",
	"workflow.moved": "Put it at a stage of the workflow",
	"workflow.moved.pass": "Passed a stage",
	"workflow.moved.changes": "Sent it back with changes",
	"workflow.moved.done": "Finished the last stage",
	"workflow.moved.lead": "Sent it to the workflow's lead",
	"workflow.moved.skip": "Passed it over a stage",
	"workflow.moved.auto": "Started it on the workflow",
	"workflow.approved": "Approved it",
	"workflow.left": "It left the workflow: its stage was removed",
	"workflow.left.work_group_changed": "It left the workflow: it moved off the work group",
	"item.work_group_changed": "Moved it to another work group",
	"item.state_changed": "Moved it",
	"work_group.holder_named": "Named you a holder on a work group's workflow",
	"work_group.holding_changed": "Changed whether they take a work group's workflow tasks",
	"work_group.workflow_changed": "Changed a work group's workflow",
	"work_group.workflow_removed": "Removed a work group's workflow",
	"work.agent_stalled": "An agent teammate stopped without acting",
	"work.agent_stalled.stopped": "An agent teammate's run was stopped",
	"work.agent_stalled.failed": "An agent teammate's run failed",
	"work.agent_stalled.skipped": "An agent teammate's run was skipped",
	"agent.resumed": "Resumed an agent teammate",
	"question.asked": "Asked you a question",
	"question.answered": "Answered a question",
	"question.readdressed": "Passed a question to you",
	"question.withdrawn": "Withdrew a question",
	"signal.reported": "Reported a finding",
	"signal.joined": "Another signal about this task arrived",
	"signal.split": "Made a joined signal its own task",
	"signal.waiting": "A finding waits for you on a work group",
};

/** A notification's label: by its kind, or for one whose detail says more, such as how an agent's run ended, by that. */
export function eventLabel(kind: string, detail?: Record<string, unknown>): string {
	return EVENTS[detail === undefined ? kind : eventKey({ kind, detail })] ?? EVENTS[kind] ?? kind;
}

/** A workflow move reads by its result: passed, skipped, sent back, finished, started as it was made, or to the lead past its rounds. */
export function eventKey(event: { kind: string; detail: Record<string, unknown> }): string {
	if (event.kind === "workflow.left" && event.detail.reason === "work_group_changed") return "workflow.left.work_group_changed";
	if (event.kind === "work.agent_stalled" && ["stopped", "failed", "skipped"].includes(String(event.detail.state))) return `work.agent_stalled.${String(event.detail.state)}`;
	if (event.kind !== "workflow.moved") return event.kind;
	if (event.detail.done === true) return "workflow.moved.done";
	if (event.detail.reason === "auto_start") return "workflow.moved.auto";
	if (typeof event.detail.reason === "string") return "workflow.moved.lead";
	if (Array.isArray(event.detail.skipped)) return "workflow.moved.skip";
	return typeof event.detail.result === "string" ? `workflow.moved.${event.detail.result}` : event.kind;
}

/** Whether a workflow move's detail, or a hand-off, is a code host hook's (t10-collab's docs/code-host.md): GitHub made it, not a person. */
export const byCodeHost = (detail: Record<string, unknown> | undefined) => detail?.source === "code_host";

/** The name a code host move shows as its maker. */
export const CODE_HOST_NAME = "GitHub";

/** A code host move as a line reads: "GitHub: pull request merged", "GitHub: check failed, back to Build". */
export function codeHostLabel(detail: Record<string, unknown>, stageName: (id: string) => string, t: (text: string, vars?: Record<string, string | number>) => string): string {
	switch (detail.code_event) {
		case "merged":
			return t("GitHub: pull request merged");
		case "checks_failed": {
			const to = typeof detail.to_stage === "string" && detail.to_stage !== "" ? stageName(detail.to_stage) : "";
			return to === "" ? t("GitHub: check failed, to the lead") : t("GitHub: check failed, back to {stage}", { stage: to });
		}
		case "closed":
			return t("GitHub: pull request closed without merging, to the lead");
		default:
			return t("GitHub moved it");
	}
}

/** What woke an agent teammate's run, from the kind of event t10-collab posted and who caused it. */
export function runCause(kind: string, name: string, t: (text: string, vars?: Record<string, string | number>) => string): string {
	switch (kind) {
		case "work.offered":
			return t("Offered work by {name}", { name });
		case "work.assigned":
			return t("Assigned work by {name}", { name });
		case "work.accepted":
			return t("{name} accepted what it sent", { name });
		case "work.declined":
			return t("{name} declined what it sent", { name });
		case "work.commented":
			return t("Comment by {name}", { name });
		case "work_group.item_added":
			return t("{name} added a task to its work group", { name });
		case "work.resumed":
			return t("{name} asked it to carry on", { name });
		case "work.signal_added":
			return t("Another signal about its task arrived");
		default:
			return kind;
	}
}
