import { expect, type Page, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// New work group from a template, on the Work groups page, against team-fake.ts: what a template makes, and finishing a team that failed part way.

/** Fills the steps up to Review; the software template's roles start beside the code, on Coder. */
async function fillSoftwareTeam(page: Page, name: string, approve = false) {
	await page.goto("/t/ten_a/work-groups");
	await page.getByRole("button", { name: "From a template" }).click();
	const dialog = page.getByRole("dialog", { name: "New work group" });
	await expect(dialog.getByLabel("A person approves before merge")).not.toBeChecked();
	if (approve) await dialog.getByLabel("A person approves before merge").check();
	await dialog.getByLabel("Work group name").fill(name);
	await dialog.getByRole("button", { name: "Next" }).click();
	for (const role of ["builder", "reviewer", "tester"]) await expect(dialog.getByTestId(`team-role-${role}`).getByRole("radio", { name: /Coder/ })).toHaveAttribute("aria-checked", "true");
	// The Coordinator holds no stage, so it starts in t10, and leads with the admin behind it.
	const coordinator = dialog.getByTestId("team-role-coordinator");
	await expect(coordinator.getByRole("radio", { name: /Assistant/ })).toHaveAttribute("aria-checked", "true");
	await expect(coordinator).toContainText("Leads the workflow; Ada gets a task when its budget is spent");
	await dialog.getByRole("button", { name: "Next" }).click();
	return dialog;
}

test("a tenant admin makes a Software delivery work group", async ({ page }) => {
	const w = new World();
	await serve(page, w);
	const dialog = await fillSoftwareTeam(page, "Payments");
	await expect(dialog.getByRole("list", { name: "Workflow" })).toContainText("Builder");
	await expect(dialog).toContainText("Next you connect runners for Builder, Reviewer, Tester.");
	await expect(dialog.getByTestId("team-review-coordinator")).toContainText("The workflow, led by Coordinator with Ada to escalate to");
	await dialog.getByRole("button", { name: "Create work group" }).click();

	// Connect runners: one key each, one script, and each teammate turns connected when its runner calls in.
	const runners = page.getByRole("dialog", { name: "Connect runners" });
	await runners.getByLabel("Repository").fill("git@github.com:acme/payments.git");
	await runners.getByRole("button", { name: "Make runner keys" }).click();
	const script = runners.getByLabel("Script that starts the runners");
	// The keys are made by then; read them only once the script shows them.
	await expect(script).toContainText("T10_RUNNER_KEY=t10rk_");
	const external = w.automations.filter((a) => a.target === "external");
	expect(external.every((a) => w.runnerKeys[a.id] !== undefined)).toBe(true);
	for (const a of external) await expect(script).toContainText(`T10_RUNNER_KEY=${w.runnerKeys[a.id]} t10-runner -repo payments-${a.name.split(" ")[0]?.toLowerCase()}`);
	await expect(script).toContainText('git clone "$REPO" payments-builder');
	for (const a of external) w.runners[a.id] = 1;
	await expect(runners.getByTestId("runner-connected")).toHaveCount(3, { timeout: 10_000 });
	await runners.getByRole("button", { name: "Open the work group" }).click();
	await expect(page).toHaveURL(/\/work-groups\/lst_/);

	expect(w.lists).toHaveLength(1);
	const list = w.lists[0]!;
	expect(list.name).toBe("Payments");
	expect(w.teammates.map((t) => t.title)).toEqual(["Builder", "Reviewer", "Tester", "Coordinator"]);
	const accounts = w.teammates.map((t) => t.account);
	expect(list.members.map((m) => m.user_id).sort()).toEqual(["usr_a", ...accounts].sort());
	for (const account of accounts) expect(w.intake[account]?.work_groups).toEqual([list.id]);
	expect(w.automations.map((a) => a.target)).toEqual(["external", "external", "external", "session_per_ref"]);
	for (const a of w.automations) expect(a.event_kinds).toContain("work.answered");
	expect(w.automations[3]?.event_kinds).toContain("work.agent_stalled");
	// The Coordinator leads, with the admin who made the team to escalate to.
	expect(list.workflow).toMatchObject({ lead: accounts[3], lead_kind: "agent", escalate_to: "usr_a", autonomy: 5 });
	// Agent-run: tests gate Build and Test, Review is kept from Build, and the Reviewer merges; nothing is people only.
	expect(list.workflow?.stages.map((s) => s.name)).toEqual(["Build", "Review", "Test", "Merge"]);
	expect(list.workflow?.stages[0]?.holders).toEqual([accounts[0]]);
	expect(list.workflow?.stages[0]?.outputs?.properties.pull_request?.type).toBe("link");
	expect(list.workflow?.stages[0]?.outputs?.required).toEqual(["pull_request", "tests"]);
	expect(list.workflow?.stages[0]?.pass_if).toEqual([{ field: "output.tests", in: ["passed"] }]);
	expect(list.workflow?.stages[1]?.not_held_by).toEqual(["stg_build"]);
	expect(list.workflow?.stages[2]?.pass_if).toEqual([{ field: "output.tests", in: ["passed"] }]);
	expect(list.workflow?.stages[3]?.holders).toEqual([accounts[1]]);
	expect(list.workflow?.stages.some((s) => s.people_only === true)).toBe(false);
	// A new software team: Merge moves on a merged pull request, Review and Test on a failing check.
	expect(list.workflow?.stages.map((s) => s.code_events)).toEqual([undefined, ["checks_failed"], ["checks_failed"], ["merged"]]);
	expect(list.charter?.text).toContain("Done means");
	await expect(page.getByRole("region", { name: "Board" })).toBeVisible();
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await expect(page.locator("section.list-charter")).toContainText("Done means");
	await expect(page.getByRole("list", { name: "Workflow" })).toContainText("Build hands on: Pull request (required), Tests (required)");
});

test("a team that wants a person to approve gets Approve, held by the admin, in place of Merge", async ({ page }) => {
	const w = new World();
	await serve(page, w);
	const dialog = await fillSoftwareTeam(page, "Payments", true);
	await dialog.getByRole("button", { name: "Create work group" }).click();
	await expect(page.getByRole("dialog", { name: "Connect runners" })).toBeVisible();
	const stages = w.lists[0]?.workflow?.stages ?? [];
	expect(stages.map((s) => s.name)).toEqual(["Build", "Review", "Test", "Approve"]);
	expect(stages[3]).toMatchObject({ holders: ["usr_a"], people_only: true, not_held_by: ["stg_build"], code_events: ["merged"] });
});

test("a Blank work group has its people and no workflow", async ({ page }) => {
	const w = new World();
	await serve(page, w);
	await page.goto("/t/ten_a/work-groups");
	await page.getByRole("button", { name: "From a template" }).click();
	const dialog = page.getByRole("dialog", { name: "New work group" });
	await dialog.getByRole("radio", { name: /Blank/ }).click();
	await dialog.getByLabel("Work group name").fill("Ops");
	await dialog.getByRole("button", { name: "Next" }).click();
	await dialog.getByRole("button", { name: "Create work group" }).click();
	await expect(page).toHaveURL(/\/work-groups\/lst_/);
	expect(w.lists[0]?.workflow).toBeUndefined();
	expect(w.lists[0]?.charter).toBeUndefined();
	expect(w.teammates).toHaveLength(0);
});

test("From a template isn't offered to a member without the admin role", async ({ page }) => {
	const w = new World();
	w.role = "member";
	await serve(page, w);
	await page.goto("/t/ten_a/work-groups");
	await expect(page.getByRole("heading", { name: "Work groups" })).toBeVisible();
	await expect(page.getByRole("button", { name: "From a template" })).toHaveCount(0);
});

test("a work group whose workflow save failed is finished from its list", async ({ page }) => {
	const w = new World();
	w.failNext.add("PUT /workflow");
	await serve(page, w);
	const dialog = await fillSoftwareTeam(page, "Payments");
	await dialog.getByRole("button", { name: "Create work group" }).click();
	await expect(dialog.getByRole("alert")).toContainText("The work group was made in part");
	expect(w.lists[0]?.workflow).toBeUndefined();
	await dialog.getByRole("link", { name: "Open the work group to finish setup" }).click();

	const setup = page.getByTestId("team-setup");
	await expect(setup).toContainText("Missing: the workflow, the charter.");
	await setup.getByRole("button", { name: "Finish setup" }).click();
	await expect(setup).toHaveCount(0);
	expect(w.lists).toHaveLength(1);
	expect(w.teammates).toHaveLength(4);
	expect(w.lists[0]?.workflow?.stages).toHaveLength(4);
	expect(w.lists[0]?.charter).toBeDefined();
	// Again on a complete team, nothing changes and nothing is offered.
	await page.reload();
	await expect(page.getByTestId("team-setup")).toHaveCount(0);
});

/** A Software delivery work group made in another browser: its Builder and Reviewer were made, its Tester wasn't. */
function halfMade(w: World) {
	w.people.push({ user_id: "acc_b", display_name: "Ada's builder", agent: true }, { user_id: "acc_r", display_name: "Reviewer", agent: true });
	const list = w.addList("Payments", "usr_lead");
	list.template = "software";
	list.members.push({ user_id: "usr_a", role: "owner", source: "manual" }, { user_id: "acc_b", role: "member", source: "manual", team_role: "builder" }, { user_id: "acc_r", role: "member", source: "manual", team_role: "reviewer" });
	for (const [account, title] of [["acc_b", "Ada's builder"], ["acc_r", "Reviewer"]] as const) {
		w.teammates.push({ id: `tm_${account}`, account, agent: "coder", title, state: "active", bundle_major: 1, created_by: "usr_lead", created_at: "", updated_at: "", version: 1 });
		w.intake[account] = { user_id: account, everyone: false, units: [], work_groups: [list.id] };
	}
	return list;
}

test("another admin, in another browser, finishes a half-made work group from collab's labels", async ({ page }) => {
	const w = new World();
	const list = halfMade(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	const setup = page.getByTestId("team-setup");
	// The renamed Builder still fills its role, so only the Tester, the Coordinator and what comes after them are missing.
	await expect(setup).toContainText("Missing: Tester, Coordinator, the workflow, the charter.");
	await setup.getByRole("button", { name: "Finish setup" }).click();
	await expect(setup).toHaveCount(0);
	expect(w.teammates.map((one) => one.title)).toEqual(["Ada's builder", "Reviewer", "Tester", "Coordinator"]);
	const tester = w.teammates[2]?.account;
	expect(w.list(list.id)?.members.find((m) => m.user_id === tester)?.team_role).toBe("tester");
	expect(w.list(list.id)?.workflow?.stages.map((stage) => stage.holders[0])).toEqual(["acc_b", "acc_r", tester, "acc_r"]);
	expect(w.list(list.id)?.workflow).toMatchObject({ lead: w.teammates[3]?.account, escalate_to: "usr_lead" });
});

test("a complete work group whose teammate was renamed offers nothing to finish", async ({ page }) => {
	const w = new World();
	const list = halfMade(w);
	w.people.push({ user_id: "acc_t", display_name: "Tester", agent: true });
	list.members.push({ user_id: "acc_t", role: "member", source: "manual", team_role: "tester" });
	list.workflow = { work_group_id: list.id, version: 1, rounds: 3, lead: "usr_lead", auto_start: true, updated_by: "usr_lead", updated_at: "", stages: [{ id: "stg_build", name: "Build", holders: ["acc_b"] }] };
	list.charter = { text: "Done means merged.", by: "usr_lead", at: "" };
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await expect(page.getByRole("heading", { name: "Payments" })).toBeVisible();
	await expect(page.getByTestId("team-setup")).toHaveCount(0);
});

test("archiving a work group pauses the teammates that work only for it, and Resume brings one back", async ({ page }) => {
	const w = new World();
	const list = halfMade(w);
	list.members.find((m) => m.user_id === "usr_a")!.role = "owner";
	// Reviewer also takes work from another work group, so it carries on.
	w.intake.acc_r!.work_groups.push("lst_other");
	for (const account of ["acc_b", "acc_r"]) w.automations.push({ id: `aut_${account}`, name: "intake", agent: "coder", instruction: "", state: "active", trigger: "event", event_kinds: [], principal: account, runs_per_day: 24, target: "external" });
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("button", { name: "Work group settings" }).click();
	await page.getByRole("button", { name: "Archive work group" }).click();
	const dialog = page.getByRole("dialog", { name: "Archive this work group?" });
	const windDown = dialog.getByTestId("wind-down");
	await expect(windDown).toContainText("Ada's builder");
	await expect(windDown).not.toContainText("Reviewer");
	await expect(windDown.getByRole("radio", { name: /Pause them/ })).toBeChecked();
	await dialog.getByRole("button", { name: "Archive" }).click();
	await expect(dialog).toHaveCount(0);
	expect(w.list(list.id)?.archived_at).toBeTruthy();
	expect(w.teammates.find((one) => one.account === "acc_b")?.state).toBe("paused");
	expect(w.automations.find((one) => one.principal === "acc_b")?.state).toBe("paused");
	expect(w.teammates.find((one) => one.account === "acc_r")?.state).toBe("active");

	// Restoring leaves it paused; the People tab offers Resume.
	await page.getByRole("button", { name: "Restore" }).click();
	await expect.poll(() => w.list(list.id)?.archived_at ?? null).toBeNull();
	expect(w.teammates.find((one) => one.account === "acc_b")?.state).toBe("paused");
	await page.getByRole("tab", { name: /People/ }).click();
	await page.getByRole("button", { name: "Resume" }).click();
	await expect.poll(() => w.teammates.find((one) => one.account === "acc_b")?.state).toBe("active");
});

test("an owner who isn't an admin sees which agents stay active when archiving", async ({ page }) => {
	const w = new World();
	w.role = "member";
	const list = halfMade(w);
	list.members.find((m) => m.user_id === "usr_a")!.role = "owner";
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("button", { name: "Work group settings" }).click();
	await page.getByRole("button", { name: "Archive work group" }).click();
	const dialog = page.getByRole("dialog", { name: "Archive this work group?" });
	await expect(dialog.getByTestId("wind-down")).toContainText("A tenant admin can pause them.");
	await expect(dialog.getByRole("radio")).toHaveCount(0);
	await dialog.getByRole("button", { name: "Archive" }).click();
	await expect.poll(() => w.list(list.id)?.archived_at ?? null).toBeTruthy();
	expect(w.teammates.every((one) => one.state === "active")).toBe(true);
});

test("a code role on an agent in t10 is warned, and a work group with no runners says its stages wait", async ({ page }) => {
	const w = new World();
	await serve(page, w);
	await page.goto("/t/ten_a/work-groups");
	await page.getByRole("button", { name: "From a template" }).click();
	const dialog = page.getByRole("dialog", { name: "New work group" });
	await dialog.getByLabel("Work group name").fill("Payments");
	await dialog.getByRole("button", { name: "Next" }).click();
	const reviewer = dialog.getByTestId("team-role-reviewer");
	await reviewer.getByRole("radio", { name: /Assistant/ }).click();
	await expect(reviewer.getByRole("note")).toContainText("an agent in t10 can't reach");
	await expect(dialog.getByTestId("team-role-builder").getByRole("note")).toHaveCount(0);
	await dialog.getByRole("button", { name: "Next" }).click();
	await expect(dialog).toContainText("Next you connect runners for Builder, Tester.");
	await dialog.getByRole("button", { name: "Create work group" }).click();
	const runners = page.getByRole("dialog", { name: "Connect runners" });
	await expect(runners.getByRole("list", { name: "Runners" }).getByRole("listitem")).toHaveCount(2);
	expect(w.automations.map((a) => a.target)).toEqual(["external", "session_per_ref", "external", "session_per_ref"]);
	await runners.getByRole("button", { name: "Do this later" }).click();
	await expect(page).toHaveURL(/\/work-groups\/lst_/);
	await expect(page.getByRole("region", { name: "Board" })).toContainText("No runner");
	const waiting = page.getByRole("status").filter({ hasText: "Tasks at Build, Test wait" });
	await expect(waiting).toContainText("work through a runner beside your code, and none is connected");
	await expect(waiting.getByRole("link", { name: /Connect .*runner/ })).toHaveCount(2);
});
