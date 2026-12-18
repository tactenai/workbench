import { describe, expect, it } from "vitest";
import { conditionText, type GatedStage, gateFields, gateMessage, gateProblems, labelledWays, pruneConditions, separationStarves, valuesOf } from "./gates.ts";

const t = (text: string, values?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? ""));
const name = (id: string) => (id === "acc_builder" ? "Builder" : id);

const stage = (patch: Partial<GatedStage>): GatedStage => ({
	id: "stg_approve",
	holders: ["raj"],
	people_only: false,
	not_held_by: [],
	approvals: 0,
	pass_if: [],
	next: [],
	outputs: [
		{ key: "tests", title: "Tests", kind: "choice", options: "passed, failed" },
		{ key: "green", title: "Green", kind: "boolean" },
		{ key: "notes", title: "Notes", kind: "string" },
	],
	...patch,
});

describe("gateProblems", () => {
	it("finds nothing in a stage without gates", () => {
		expect(gateProblems(stage({}), t, name)).toEqual([]);
	});
	it("names an agent on a people-only stage", () => {
		expect(gateProblems(stage({ people_only: true, holders: ["raj", "acc_builder"] }), t, name)).toEqual(["Only people hold this stage, but Builder is an agent"]);
	});
	it("refuses approvals beyond the holders", () => {
		expect(gateProblems(stage({ people_only: true, approvals: 2 }), t, name)).toEqual(["It needs 2 approvals but has 1 holders"]);
	});
	it("refuses pass_if on text, and passes it on a choice", () => {
		expect(gateProblems(stage({ pass_if: [{ field: "output.notes", in: ["ok"] }] }), t, name)).toHaveLength(1);
		expect(gateProblems(stage({ pass_if: [{ field: "output.tests", in: ["passed"] }] }), t, name)).toEqual([]);
	});
	it("asks for exactly one Otherwise way among checked ways", () => {
		const bug = { stage: "stg_fix", if: { field: "output.tests", in: ["failed"] } };
		expect(gateProblems(stage({ next: [bug, { stage: "stg_ship", if: { field: "item.priority", in: ["high"] } }] }), t, name)).toEqual(["With conditions on its ways, exactly one way is the Otherwise way"]);
		expect(gateProblems(stage({ next: [bug, { stage: "stg_design" }] }), t, name)).toEqual([]);
	});
});

describe("conditions", () => {
	it("offers a field's values", () => {
		expect(valuesOf("output.tests", stage({}).outputs)).toEqual(["passed", "failed"]);
		expect(valuesOf("output.green", stage({}).outputs)).toEqual([true, false]);
		expect(valuesOf("item.priority", [])).toEqual(["low", "normal", "high"]);
		expect(valuesOf("output.notes", stage({}).outputs)).toEqual([]);
	});
	it("labels checked ways with their condition and the fallback as Otherwise", () => {
		const ways = labelledWays(
			[
				{ stage: "stg_hotfix", if: { field: "item.priority", in: ["high"] } },
				{ stage: "stg_fix", if: { field: "output.kind", in: ["bug", "crash"] } },
				{ stage: "stg_design", when: "a feature" },
			],
			[{ key: "kind", title: "Kind" }],
			t,
		);
		expect(ways.map((way) => way.when)).toEqual(["Priority is High", "Kind is bug or crash", "Otherwise"]);
		expect(conditionText({ field: "output.green", in: [true] }, [{ key: "green", title: "Green" }], t)).toBe("Green is yes");
	});
	it("leaves unchecked ways as they are", () => {
		const ways = [{ stage: "stg_fix", when: "it's a bug" }];
		expect(labelledWays(ways, [], t)).toBe(ways);
	});
});

describe("separationStarves", () => {
	const stages = [
		{ id: "stg_build", holders: ["ada", "raj"] },
		{ id: "stg_approve", holders: ["raj"] },
	];
	it("warns when every holder also builds", () => {
		expect(separationStarves({ holders: ["raj"], not_held_by: ["stg_build"] }, stages)).toBe(true);
		expect(separationStarves({ holders: ["raj", "mei"], not_held_by: ["stg_build"] }, stages)).toBe(false);
		expect(separationStarves({ holders: ["raj"], not_held_by: [] }, stages)).toBe(false);
	});
});

describe("pruneConditions", () => {
	it("drops conditions on outputs that are gone, and values a choice no longer has", () => {
		const pruned = pruneConditions(
			{
				pass_if: [
					{ field: "output.tests", in: ["passed", "skipped"] },
					{ field: "output.gone", in: [true] },
				],
				next: [
					{ stage: "stg_fix", if: { field: "output.gone", in: [true] } },
					{ stage: "stg_hot", if: { field: "item.priority", in: ["high"] } },
				],
			},
			[{ key: "tests", title: "Tests", kind: "choice", options: "passed, failed" }],
		);
		expect(pruned.pass_if).toEqual([{ field: "output.tests", in: ["passed"] }]);
		expect(pruned.next).toEqual([{ stage: "stg_fix" }, { stage: "stg_hot", if: { field: "item.priority", in: ["high"] } }]);
	});
});

describe("gateMessage", () => {
	it("names each output by its title", () => {
		const message = "this stage passes only when green must be true, tests must be passed: send the item back with changes, or fix it and pass again";
		expect(gateFields(message)).toEqual([
			{ key: "green", values: ["true"] },
			{ key: "tests", values: ["passed"] },
		]);
		expect(gateMessage("gate_failed", message, { tests: "Tests", green: "Green" }, t)).toBe("This stage passes only when Green is yes, Tests is passed. Fix it and pass again, or send it back.");
	});
	it("says which gate refused", () => {
		expect(gateMessage("separation_of_duties", "", {}, t)).toContain("kept apart");
	});
});
