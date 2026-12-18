import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// An agent as a workflow's lead, against team-fake.ts, which checks the lead as collab does (add-agent-coordinator):
// choosing it in the editor with a person to escalate to, and its budget and an escalation on a task.

function team(w: World, intake = true) {
	w.people.push({ user_id: "usr_raj", display_name: "Raj" }, { user_id: "acc_coord", display_name: "Coordinator", agent: true }, { user_id: "acc_build", display_name: "Builder", agent: true });
	const list = w.addList("Payments");
	list.members.push({ user_id: "usr_raj", role: "owner", source: "manual" }, { user_id: "acc_coord", role: "member", source: "manual", team_role: "coordinator" }, { user_id: "acc_build", role: "member", source: "manual" });
	w.intake.acc_build = { user_id: "acc_build", everyone: false, units: [], work_groups: [list.id] };
	w.intake.acc_coord = { user_id: "acc_coord", everyone: false, units: [], work_groups: intake ? [list.id] : [] };
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: [
			{ id: "stg_build", name: "Build", holders: ["acc_build"], holder: "acc_build" },
			{ id: "stg_ship", name: "Ship", holders: ["usr_a"], holder: "usr_a" },
		],
	};
	return list;
}

test("an owner makes the Coordinator the lead, with Raj to escalate to after 3", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.locator('[data-flow="start"]').click();
	await editor.getByLabel("Lead").selectOption("acc_coord");
	await editor.getByTestId("wf-escalate-to").selectOption("usr_raj");
	await editor.getByTestId("wf-autonomy").fill("3");
	await expect(editor.getByTestId("wf-coordinator-help")).toContainText("Coordinator coordinates");
	await expect(editor.getByTestId("wf-coordinator-help")).toContainText("the task goes to Raj");
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page).toHaveURL(/view=workflow$/);
	const saved = w.writes.findLast((write) => write.path.endsWith("/workflow"))?.body;
	expect(saved).toMatchObject({ lead: "acc_coord", escalate_to: "usr_raj", autonomy: 3 });
	await expect(page.getByTestId("flow-coordinator")).toContainText("Coordinator coordinates, up to 3 times a task; then the task goes to Raj.");
});

test("an agent lead that doesn't take the work group's work is a problem until it does", async ({ page }) => {
	const w = new World();
	const list = team(w, false);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.locator('[data-flow="start"]').click();
	await editor.getByLabel("Lead").selectOption("acc_coord");
	await expect(editor.locator(".wf-panel .inline-error")).toContainText("Coordinator doesn't take work from this work group");
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
	// A person lead needs neither.
	await editor.getByLabel("Lead").selectOption("usr_a");
	await expect(editor.getByTestId("wf-escalate-to")).toHaveCount(0);
});

test("a task shows the coordinator's budget, and says when it was escalated", async ({ page }) => {
	const w = new World();
	const list = team(w);
	Object.assign(list.workflow!, { lead: "acc_coord", lead_kind: "agent", escalate_to: "usr_a", autonomy: 5 });
	const item = w.addItem("Refund limit", list.id);
	w.move(item, "usr_a", list.workflow!.stages[0], "started", "");
	w.autonomyUsed[item.id] = 2;
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	await expect(page.getByTestId("coordinator-budget")).toContainText("Coordinator: 2 of 5 used");
	await expect(page.getByTestId("coordinator-escalated")).toHaveCount(0);

	// The budget is spent: collab sends the task to Ada with a note from its own rows.
	w.autonomyUsed[item.id] = 5;
	item.owners = ["usr_a"];
	w.event(item.id, "acc_build", "workflow.moved", { to: "usr_a", reason: "autonomy_spent", note: "Agents acted on this task 5 times since a person last did, the coordinator's budget of 5." });
	await page.reload();
	const escalated = page.getByTestId("coordinator-escalated");
	await expect(escalated).toContainText("Escalated: the coordinator's budget is spent");
	await expect(escalated).toContainText("to Ada");
	await expect(escalated).toContainText("Agents acted on this task 5 times");
	await expect(page.getByTestId("coordinator-budget")).toContainText("5 of 5 used");
	// History says why it went to a person.
	await expect(page.getByText("to Ada, because the coordinator's budget is spent")).toBeVisible();
});
