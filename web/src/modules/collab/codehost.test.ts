import { describe, expect, it } from "vitest";
import { outcomeText, payloadURL } from "./CodeHost.tsx";
import { byCodeHost, codeHostLabel } from "./events.ts";
import { type CodeEventStage, codeEventProblems } from "./gates.ts";

const t = (text: string, values?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? ""));

const stage = (patch: Partial<CodeEventStage>): CodeEventStage => ({ code_events: [], outputs: [], approvals: 0, pass_if: [], next: [], on_changes: "", ...patch });

describe("a stage's GitHub events, as collab checks them", () => {
	it("refuses a merge where a pass with no output can't happen", () => {
		expect(codeEventProblems(stage({ code_events: ["merged"] }), t)).toEqual([]);
		expect(codeEventProblems(stage({ code_events: ["merged"], outputs: [{ required: true }] }), t)).toHaveLength(1);
		expect(codeEventProblems(stage({ code_events: ["merged"], outputs: [{ required: false }] }), t)).toEqual([]);
		expect(codeEventProblems(stage({ code_events: ["merged"], approvals: 2 }), t)).toHaveLength(1);
		expect(codeEventProblems(stage({ code_events: ["merged"], pass_if: [{ field: "output.tests", in: ["passed"] }] }), t)).toHaveLength(1);
		expect(codeEventProblems(stage({ code_events: ["merged"], next: [{ stage: "a", when: "x" }, { stage: "b", when: "y" }] }), t)).toHaveLength(1);
		expect(codeEventProblems(stage({ code_events: ["merged"], next: [{ stage: "a", if: { field: "item.priority", in: ["high"] } }, { stage: "b" }] }), t)).toEqual([]);
	});

	it("needs somewhere to send a task back for a failed check", () => {
		expect(codeEventProblems(stage({ code_events: ["checks_failed"] }), t)).toHaveLength(1);
		expect(codeEventProblems(stage({ code_events: ["checks_failed"], on_changes: "stg_build" }), t)).toEqual([]);
	});
});

describe("a code host move in the History", () => {
	const stages = (id: string) => (id === "stg_build" ? "Build" : "");
	it("reads as GitHub's", () => {
		expect(byCodeHost({ source: "code_host" })).toBe(true);
		expect(byCodeHost({ result: "pass" })).toBe(false);
		expect(codeHostLabel({ code_event: "merged" }, stages, t)).toBe("GitHub: pull request merged");
		expect(codeHostLabel({ code_event: "checks_failed", to_stage: "stg_build" }, stages, t)).toBe("GitHub: check failed, back to Build");
		expect(codeHostLabel({ code_event: "closed", to_stage: "" }, stages, t)).toBe("GitHub: pull request closed without merging, to the lead");
	});
});

describe("the Code host card", () => {
	it("gives the payload URL at Workbench's public address", () => {
		expect(payloadURL({ path: "/hooks/v1/code/hk_1" }, "https://t10.example.com/")).toBe("https://t10.example.com/hooks/v1/code/hk_1");
	});
	it("says what each delivery did", () => {
		expect(outcomeText("moved", 2, t)).toBe("Moved 2 tasks");
		expect(outcomeText("stale_commit", 0, t)).toBe("A check on an older commit: nothing moved");
	});
});
