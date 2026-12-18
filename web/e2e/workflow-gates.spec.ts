import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// A stage's gates, against team-fake.ts, which checks them as collab does: setting them in the editor, checked ways,
// approvals on a task, and a pass a gate refuses.

const tests = { properties: { tests: { type: "string", title: "Tests", enum: ["passed", "failed"] } }, order: ["tests"], required: ["tests"] };

function team(w: World) {
	w.people.push({ user_id: "usr_raj", display_name: "Raj" }, { user_id: "usr_mei", display_name: "Mei" }, { user_id: "acc_builder", display_name: "Builder", agent: true });
	w.intake.acc_builder = { user_id: "acc_builder", everyone: true, units: [], work_groups: [] };
	const list = w.addList("Payments");
	list.members.push({ user_id: "usr_raj", role: "owner", source: "manual" }, { user_id: "usr_mei", role: "owner", source: "manual" }, { user_id: "acc_builder", role: "member", source: "manual" });
	const stage = (name: string, holders: string[], extra: object = {}) => ({ id: `stg_${name.toLowerCase()}`, name, holders, holder: holders[0] as string, ...extra });
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: [stage("Build", ["usr_a"], { outputs: tests }), stage("Review", ["usr_a"], { on_changes: "stg_build" }), stage("Test", ["usr_a"]), stage("Approve", ["usr_raj", "usr_mei"])],
	};
	return list;
}

test("Raj gates Approve: only people, and not whoever did Build", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Approve" }).click();
	const gates = editor.getByRole("region", { name: "Gates of Approve" });
	await gates.getByLabel("Only people hold this stage").check();
	await gates.getByLabel("Build").check();
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page).toHaveURL(/view=workflow$/);
	const saved = w.writes.findLast((write) => write.path.endsWith("/workflow"))?.body as { stages: { name: string; people_only?: boolean; not_held_by?: string[] }[] };
	expect(saved.stages.find((stage) => stage.name === "Approve")).toMatchObject({ people_only: true, not_held_by: ["stg_build"] });
	expect(saved.stages.find((stage) => stage.name === "Build")?.people_only).toBeUndefined();
});

test("an agent on a people-only stage is a problem until it's fixed", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const build = list.workflow?.stages[0];
	if (build !== undefined) build.holders = ["acc_builder"];
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Build" }).click();
	await editor.getByRole("region", { name: "Gates of Build" }).getByLabel("Only people hold this stage").check();
	await expect(editor.locator(".wf-panel .inline-error")).toContainText("Only people hold this stage, but Builder is an agent");
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
	await editor.getByRole("button", { name: "Remove Builder from Build" }).click();
	await editor.getByRole("button", { name: "Add a holder to Build" }).click();
	await page.locator(".wf-menu").getByRole("button", { name: /Ada/ }).click();
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("an owner sends urgent bugs to Hotfix and bugs to Fix, otherwise to Design", async ({ page }) => {
	const w = new World();
	const list = w.addList("Payments");
	const stage = (name: string, extra: object = {}) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_a"], holder: "usr_a", ...extra });
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: [
			stage("Triage", { outputs: { properties: { kind: { type: "string", title: "Kind", enum: ["bug", "feature"] } }, order: ["kind"], required: ["kind"] } }),
			stage("Hotfix", { next: [{ stage: "stg_ship" }] }),
			stage("Fix", { next: [{ stage: "stg_ship" }] }),
			stage("Design"),
			stage("Ship"),
		],
	};
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Triage" }).click();
	await editor.getByRole("button", { name: "Let its holder choose between ways" }).click();
	await editor.getByRole("button", { name: "Add another way" }).click();
	await editor.getByLabel("Way 1 of Triage", { exact: true }).selectOption({ label: "Hotfix (the next stage)" });
	await editor.getByLabel("Way 2 of Triage", { exact: true }).selectOption({ label: "Fix" });
	await editor.getByLabel("Way 3 of Triage", { exact: true }).selectOption({ label: "Design" });
	await editor.getByLabel("How way 1 of Triage is chosen").selectOption({ label: "Only when Priority is" });
	await editor.getByRole("group", { name: "Values for way 1 of Triage" }).getByLabel("High").check();
	await editor.getByLabel("How way 2 of Triage is chosen").selectOption({ label: "Only when Kind is" });
	await editor.getByRole("group", { name: "Values for way 2 of Triage" }).getByLabel("bug").check();
	await expect(editor.locator(".wf-way").nth(2)).toContainText("Any other pass");
	await expect(editor.locator(".flow.branched .flow-way")).toHaveText(["Priority is High", "Kind is bug", "Otherwise"]);
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page).toHaveURL(/view=workflow$/);
	const saved = w.writes.findLast((write) => write.path.endsWith("/workflow"))?.body as { stages: { name: string; next?: unknown[] }[] };
	expect(saved.stages[0]?.next).toEqual([
		{ stage: "stg_hotfix", if: { field: "item.priority", in: ["high"] } },
		{ stage: "stg_fix", if: { field: "output.kind", in: ["bug"] } },
		{ stage: "stg_design" },
	]);
});

test("at a checked split the holder passes once, and collab picks the way", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const [build] = list.workflow?.stages ?? [];
	if (build !== undefined) build.next = [{ stage: "stg_test", if: { field: "output.tests", in: ["passed"] } }, { stage: "stg_review" }];
	const item = w.addItem("Refund export", list.id);
	item.stage = "stg_build";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const actions = page.locator(".task-workflow > .row-actions");
	await expect(actions.getByRole("button", { name: /^Pass to/ })).toHaveCount(0);
	await actions.getByRole("button", { name: "Pass", exact: true }).click();
	await page.getByRole("form", { name: "Pass with outputs" }).getByLabel("Tests *").selectOption("passed");
	await page.getByRole("form", { name: "Pass with outputs" }).getByRole("button", { name: "Pass", exact: true }).click();
	await expect.poll(() => item.stage).toBe("stg_test");
	expect(w.writes.at(-1)?.body).not.toHaveProperty("to");
});

test("Mei sees Raj's approval, and her approval passes it on", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const approve = list.workflow?.stages[3];
	if (approve !== undefined) Object.assign(approve, { people_only: true, approvals: 2 });
	const item = w.addItem("Refund export", list.id);
	w.me = "usr_raj";
	item.stage = "stg_test";
	item.owners = ["usr_raj"];
	w.move(item, "usr_a", approve, "pass", "");
	w.handoffs.push({ id: "hof_raj", item: item.id, from_stage: "stg_approve", result: "approved", round: 0, by: "usr_raj", note: "", output: {}, at: new Date().toISOString() });
	w.event(item.id, "usr_raj", "workflow.approved", { stage: "stg_approve" });
	w.me = "usr_mei";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	await expect(page.locator(".stage-approvals")).toContainText("1 of 2 approved");
	await expect(page.locator(".stage-approvals")).toContainText("Raj");
	const actions = page.locator(".task-workflow > .row-actions");
	await actions.getByRole("button", { name: "Approve" }).click();
	await expect.poll(() => item.status).toBe("done");
	expect(w.handoffs.at(-1)).toMatchObject({ result: "pass", approvers: ["usr_raj", "usr_mei"] });
	await expect(page.locator(".task-activity")).toContainText("Approved it");
});

test("a pass with failed tests is refused, and the form keeps its values", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const build = list.workflow?.stages[0];
	if (build !== undefined) build.pass_if = [{ field: "output.tests", in: ["passed"] }];
	const item = w.addItem("Refund export", list.id);
	item.stage = "stg_build";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	await page.locator(".task-workflow > .row-actions").getByRole("button", { name: "Pass to Review" }).click();
	const form = page.getByRole("form", { name: "Pass with outputs" });
	await form.getByLabel("Tests *").selectOption("failed");
	await form.getByLabel("Note for the next stage").fill("two flaky tests");
	await form.getByRole("button", { name: "Pass to Review" }).click();
	await expect(form.getByRole("alert")).toHaveText("This stage passes only when Tests is passed. Fix it and pass again, or send it back.");
	await expect(form.getByLabel("Tests *")).toHaveValue("failed");
	await expect(form.getByLabel("Note for the next stage")).toHaveValue("two flaky tests");
	expect(item.stage).toBe("stg_build");
});
