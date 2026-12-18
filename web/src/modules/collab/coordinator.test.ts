import { describe, expect, it } from "vitest";
import type { ItemEvent } from "./api.ts";
import { clampAutonomy, coordinated, escalation, leadProblems } from "./coordinator.ts";

const moved = (detail: Record<string, unknown>, at = "2026-12-18T10:00:00Z"): ItemEvent => ({ id: `evt_${at}`, item_id: "wi_1", actor_user_id: "acc_test", kind: "workflow.moved", detail, at });

describe("an agent lead", () => {
	it("needs a person to escalate to", () => {
		expect(leadProblems("acc_coord", "", undefined, "lst_1")).toEqual(["escalate_to"]);
		expect(leadProblems("acc_coord", "acc_other", undefined, "lst_1")).toEqual(["escalate_to"]);
		expect(leadProblems("acc_coord", "raj", undefined, "lst_1")).toEqual([]);
	});
	it("must take the work group's work, when its intake can be read", () => {
		expect(leadProblems("acc_coord", "raj", { everyone: false, work_groups: ["lst_2"] }, "lst_1")).toEqual(["intake"]);
		expect(leadProblems("acc_coord", "raj", { everyone: true, work_groups: [] }, "lst_1")).toEqual([]);
		expect(leadProblems("acc_coord", "raj", { everyone: false, work_groups: ["lst_1"] }, "lst_1")).toEqual([]);
	});
	it("asks nothing of a person lead", () => {
		expect(leadProblems("raj", "", { everyone: false, work_groups: [] }, "lst_1")).toEqual([]);
	});
	it("is known by its kind or its account", () => {
		expect(coordinated(undefined)).toBe(false);
		const wf = { work_group_id: "lst_1", version: 1, stages: [], rounds: 3, auto_start: true, updated_by: "raj", updated_at: "" };
		expect(coordinated({ ...wf, lead: "raj", lead_kind: "person" })).toBe(false);
		expect(coordinated({ ...wf, lead: "acc_coord" })).toBe(true);
	});
	it("keeps autonomy from 1 to 20", () => {
		expect([clampAutonomy(0), clampAutonomy(5), clampAutonomy(25), clampAutonomy(Number.NaN)]).toEqual([1, 5, 20, 1]);
	});
});

describe("an escalated task", () => {
	it("is one whose latest move spent the budget", () => {
		const events = [moved({ reason: "autonomy_spent", to: "raj", note: "Agents acted on this task 5 times" }, "2026-12-18T11:00:00Z"), moved({ reason: "rounds", to: "acc_coord" })];
		expect(escalation(events)).toEqual({ to: "raj", note: "Agents acted on this task 5 times", at: "2026-12-18T11:00:00Z", by: "budget" });
	});
	it("is the latest by time, in whatever order the events came", () => {
		const events = [moved({ reason: "rounds", to: "acc_coord" }), moved({ reason: "autonomy_spent", to: "raj" }, "2026-12-18T11:00:00Z")];
		expect(escalation(events)?.to).toBe("raj");
	});
	it("isn't once it moved on", () => {
		expect(escalation([moved({ to_stage: "stg_build" }, "2026-12-18T12:00:00Z"), moved({ reason: "autonomy_spent", to: "raj" })])).toBeUndefined();
		expect(escalation([])).toBeUndefined();
		expect(escalation([moved({ reason: "coordinator", to: "raj", note: "The runner can't reach its model." })])).toMatchObject({ to: "raj", by: "coordinator" });
	});
});
