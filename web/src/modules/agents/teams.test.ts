import { describe, expect, it } from "vitest";
import { checkWorkflow } from "../collab/outputs.ts";
import { defaultAgent, finishPlan, isComplete, missingParts, needsRepository, repoName, runnerScript, TEMPLATES, templateOf, workflowOf } from "./teams.ts";

const holders = { builder: "acc_b", reviewer: "acc_r", tester: "acc_t" };

describe("work group templates", () => {
	it("each template's workflow passes the checks collab applies, in both languages", () => {
		// Blank has no workflow, so nothing is saved for it.
		for (const template of TEMPLATES.filter((each) => each.stages.length > 0)) {
			for (const language of ["en", "zh"] as const) {
				const workflow = workflowOf(template, language, holders, "usr_lead");
				expect(checkWorkflow(workflow.stages)).toEqual([]);
				for (const stage of workflow.stages) expect(stage.holders.every((holder) => holder !== "")).toBe(true);
			}
		}
	});

	it("Software delivery is agent-run: tests gate Build and Test, Review is kept from Build, and the Reviewer merges", () => {
		const workflow = workflowOf(templateOf("software"), "en", holders, "usr_lead");
		expect(workflow.stages.map((stage) => stage.name)).toEqual(["Build", "Review", "Test", "Merge"]);
		const [build, review, test, merge] = workflow.stages;
		expect(build?.outputs?.properties.pull_request?.type).toBe("link");
		expect(build?.outputs?.required).toEqual(["pull_request", "tests"]);
		expect(build?.pass_if).toEqual([{ field: "output.tests", in: ["passed"] }]);
		expect(review?.outputs?.order).toEqual(["findings"]);
		expect(review?.not_held_by).toEqual(["stg_build"]);
		expect(test?.outputs?.required).toEqual(["tests", "summary"]);
		expect(test?.pass_if).toEqual([{ field: "output.tests", in: ["passed"] }]);
		expect(merge?.holders).toEqual(["acc_r"]);
		expect(workflow.stages.some((stage) => stage.people_only === true)).toBe(false);
		expect(workflowOf(templateOf("software"), "zh", holders, "usr_lead").stages[3]?.name).toBe("合并");
	});

	it("A new software team: Merge moves on a merged pull request, and Review and Test on a failing check", () => {
		const workflow = workflowOf(templateOf("software"), "en", holders, "usr_lead");
		const byName = Object.fromEntries(workflow.stages.map((stage) => [stage.name, stage.code_events]));
		expect(byName).toEqual({ Build: undefined, Review: ["checks_failed"], Test: ["checks_failed"], Merge: ["merged"] });
		expect(workflow.stages[3]?.guide).toContain("the merge passes this stage");
		const approving = workflowOf(templateOf("software"), "en", holders, "usr_lead", true);
		expect(approving.stages[3]).toMatchObject({ name: "Approve", code_events: ["merged"] });
		expect(approving.stages[3]?.guide).toContain("the merge passes this stage");
	});

	it("Software delivery with a person approving: the lead approves last, people only and kept from Build", () => {
		const workflow = workflowOf(templateOf("software"), "en", holders, "usr_lead", true);
		expect(workflow.stages.map((stage) => stage.name)).toEqual(["Build", "Review", "Test", "Approve"]);
		expect(workflow.stages[3]).toMatchObject({ holders: ["usr_lead"], people_only: true, not_held_by: ["stg_build"] });
		expect(checkWorkflow(workflow.stages)).toEqual([]);
	});

	it("role instructions say neither where the item goes nor to add links", () => {
		for (const role of templateOf("software").roles) {
			for (const text of [role.instructions.en, role.instructions.zh]) {
				expect(text).not.toContain("work_link");
				expect(text).not.toMatch(/send (it|the item) to|pass your stage/i);
			}
		}
		expect(templateOf("blank").stages).toEqual([]);
		expect(templateOf("blank").charter.en).toBe("");
	});
});

describe("a half-made work group", () => {
	const member = (user_id: string, team_role?: string) => ({ user_id, role: "member" as const, source: "manual" as const, ...(team_role === undefined ? {} : { team_role }) });
	const members = [member("usr_lead"), member("acc_b", "builder"), member("acc_r", "reviewer"), member("acc_t", "tester"), member("acc_c", "coordinator")];

	it("lacks only what collab's labels say it hasn't", () => {
		const missing = missingParts({ id: "lst_1", name: "Payments", template: "software", members }, "en");
		expect(missing.roles).toEqual([]);
		expect(missing).toMatchObject({ workflow: true, charter: true });
		expect(isComplete(missing)).toBe(false);
		const done = missingParts({ id: "lst_1", name: "Payments", template: "software", members, workflow: {} as never, charter: { text: "x", by: "u", at: "" } }, "en");
		expect(isComplete(done)).toBe(true);
	});

	it("knows a role by its team role, whatever its teammate is called", () => {
		const withoutTester = members.filter((m) => m.user_id !== "acc_t");
		expect(missingParts({ id: "lst_1", name: "Payments", template: "software", members: withoutTester }, "en").roles.map((role) => role.key)).toEqual(["tester"]);
	});

	it("lacks nothing without a template, as for a work group made before templates were kept", () => {
		expect(isComplete(missingParts({ id: "lst_1", name: "Payments", members: [member("usr_lead")] }, "en"))).toBe(true);
	});

	it("finishes with each missing role's template defaults, on the agent that fits it", () => {
		const choices = [{ name: "assistant" }, { name: "coder", external: true }];
		const plan = finishPlan({ id: "lst_1", name: "Payments", template: "software", members: members.filter((m) => m.user_id !== "acc_t") }, "zh", "usr_me", choices);
		// No workflow yet: the first owner who's a person leads, else the caller.
		expect(plan).toMatchObject({ list: "lst_1", template: "software", lead: "usr_me", people: [] });
		expect(plan?.roles).toEqual([{ key: "tester", name: "测试", agent: "coder", external: true, instructions: templateOf("software").roles[2]?.instructions.zh }]);
	});
});

describe("teammates beside the code", () => {
	const choices = [
		{ name: "assistant", title: "Assistant" },
		{ name: "coder", title: "Coder", external: true },
	];
	it("a role that works in the repository starts on an agent beside the code, and is warned on one in t10", () => {
		const builder = templateOf("software").roles[0];
		expect(defaultAgent(choices, builder)).toBe("coder");
		expect(defaultAgent([choices[0]!], builder)).toBe("assistant");
		expect(needsRepository(builder, choices[0])).toBe(true);
		expect(needsRepository(builder, choices[1])).toBe(false);
	});

	it("the runner script gives each teammate its own clone", () => {
		expect(repoName("git@github.com:acme/Payments.git")).toBe("payments");
		expect(repoName("https://github.com/acme/web-app/")).toBe("web-app");
		const script = runnerScript("https://t10.test", "git@github.com:acme/payments.git", [
			{ name: "Builder", key: "k1" },
			{ name: "Test lead", key: "k2" },
		]);
		expect(script).toContain("export T10_URL=https://t10.test");
		expect(script).toContain('[ -d payments-builder ] || git clone "$REPO" payments-builder');
		expect(script).toContain("T10_RUNNER_KEY=k2 t10-runner -repo payments-test-lead &");
		expect(script.endsWith("wait")).toBe(true);
	});
});

describe("a team with a coordinator", () => {
	it("has it lead the workflow, with the person who made the team to escalate to", () => {
		const software = templateOf("software");
		const holders = { builder: "acc_b", reviewer: "acc_r", tester: "acc_t", coordinator: "acc_c" };
		expect(workflowOf(software, "en", holders, "usr_lead")).toMatchObject({ lead: "acc_c", escalate_to: "usr_lead", autonomy: 5 });
		// The coordinator holds no stage, and a person approval stays with the person.
		const approving = workflowOf(software, "en", holders, "usr_lead", true);
		expect(approving.stages.flatMap((stage) => stage.holders)).not.toContain("acc_c");
		expect(approving.stages.at(-1)?.holders).toEqual(["usr_lead"]);
	});

	it("without one, a person leads as before", () => {
		const wf = workflowOf(templateOf("software"), "en", { builder: "acc_b", reviewer: "acc_r", tester: "acc_t" }, "usr_lead");
		expect(wf.lead).toBe("usr_lead");
		expect(wf).not.toHaveProperty("escalate_to");
	});

	it("isn't missing from a team a person already leads", () => {
		const members = [{ user_id: "acc_b", role: "member" as const, source: "manual" as const, team_role: "builder" }, { user_id: "acc_r", role: "member" as const, source: "manual" as const, team_role: "reviewer" }, { user_id: "acc_t", role: "member" as const, source: "manual" as const, team_role: "tester" }];
		const led = { id: "lst_1", name: "Payments", template: "software" as const, members, workflow: { lead: "usr_lead", lead_kind: "person" } as never };
		expect(missingParts(led, "en").roles).toEqual([]);
		expect(missingParts({ ...led, workflow: undefined }, "en").roles.map((role) => role.key)).toEqual(["coordinator"]);
	});
});
