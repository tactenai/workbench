import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// A work group's code host, against team-fake.ts, which keeps hooks and checks stages' GitHub events as collab does: an owner
// adds a GitHub hook, ticks the events a stage moves on, and a code host move reads as GitHub's in the task's History.
// See t10-collab's docs/code-host.md.

function team(w: World) {
	w.me = "usr_raj";
	w.people.push({ user_id: "usr_raj", display_name: "Raj" }, { user_id: "usr_mei", display_name: "Mei" });
	const list = w.addList("Payments", "usr_raj");
	list.members.push({ user_id: "usr_mei", role: "member", source: "manual" });
	const stage = (name: string, extra: object = {}) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_raj"], holder: "usr_raj", ...extra });
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_raj", auto_start: false, updated_by: "usr_raj", updated_at: new Date().toISOString(),
		stages: [stage("Build"), stage("Review", { on_changes: "stg_build" }), stage("Approve", { on_changes: "stg_build" })],
	};
	return list;
}

test("Raj adds a hook", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}?view=workflow`);
	const card = page.getByRole("region", { name: "Code host" });
	await card.getByLabel("Name of the GitHub hook").fill("payments-api");
	await card.getByRole("button", { name: "Connect GitHub" }).click();
	const added = card.getByTestId("code-hook-added");
	await expect(added.getByTestId("code-hook-url")).toHaveText(new RegExp(`^https?://[^/]+/hooks/v1/code/${w.hooks[0]?.id}$`));
	await expect(added.getByTestId("code-hook-secret")).toHaveText("f".repeat(64));
	await expect(added).toContainText("won't be shown again");
	await expect(added).toContainText("Pull requests, Check suites, Check runs");

	// After a reload the hook is listed, and the secret is gone.
	w.hooks[0]!.deliveries.push({ id: "d-1", event: "pull_request", pull_url: "https://github.com/acme/payments-api/pull/42", outcome: "moved", items: ["wi_1"], at: new Date().toISOString() });
	await page.reload();
	await expect(card.getByTestId("code-hook")).toContainText("payments-api");
	await expect(card.getByTestId("code-hook")).toContainText("Moved 1 task");
	await expect(card.getByTestId("code-hook-secret")).toHaveCount(0);

	// Removing asks first.
	await card.getByRole("button", { name: "Remove" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
	await expect(card.getByTestId("code-hook")).toHaveCount(0);
	expect(w.hooks).toHaveLength(0);
});

test("a plain member sees no Code host card", async ({ page }) => {
	const w = new World();
	const list = team(w);
	w.me = "usr_mei";
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}?view=workflow`);
	await expect(page.getByRole("list", { name: "Workflow" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Code host" })).toHaveCount(0);
});

test("Approve moves on merge", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Approve" }).click();
	const events = editor.getByRole("region", { name: "GitHub events of Approve" });
	await expect(events).toContainText("Nothing moves until a hook is connected");
	await events.getByLabel("Pull request merged: pass").check();
	await events.getByLabel("A check failed: send back").check();

	// A failed check needs somewhere to go back to: Build only passes.
	await editor.getByRole("button", { name: "Edit Build" }).click();
	await editor.getByRole("region", { name: "GitHub events of Build" }).getByLabel("A check failed: send back").check();
	await expect(editor.locator(".wf-panel .inline-error")).toContainText("A failed check sends the task back");
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
	await editor.getByRole("region", { name: "GitHub events of Build" }).getByLabel("A check failed: send back").uncheck();

	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page).toHaveURL(/view=workflow$/);
	const saved = w.writes.findLast((write) => write.path.endsWith("/workflow"))?.body as { stages: { name: string; code_events?: string[] }[] };
	expect(saved.stages.find((stage) => stage.name === "Approve")?.code_events).toEqual(["merged", "checks_failed"]);
	expect(saved.stages.find((stage) => stage.name === "Build")?.code_events).toBeUndefined();
});

test("a merge needs a stage that owes no required outputs", async ({ page }) => {
	const w = new World();
	const list = team(w);
	list.workflow!.stages[2]!.outputs = { properties: { notes: { type: "string", title: "Notes" } }, order: ["notes"], required: ["notes"] };
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Approve" }).click();
	await editor.getByRole("region", { name: "GitHub events of Approve" }).getByLabel("Pull request merged: pass").check();
	await expect(editor.locator(".wf-panel .inline-error")).toContainText("A merge passes with no outputs, so this stage can't require any");
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

test("A merge in the History", async ({ page }) => {
	const w = new World();
	const list = team(w);
	list.workflow!.stages[2]!.code_events = ["merged"];
	const item = w.addItem("Refund limits", list.id, "usr_raj");
	const [build, review, approve] = list.workflow!.stages;
	w.move(item, "usr_raj", build!, "started", "");
	w.move(item, "usr_raj", review!, "pass", "");
	w.move(item, "usr_raj", approve!, "pass", "");
	w.codeMove(item, "hk_1", "merged", "GitHub: pull request merged: https://github.com/acme/payments-api/pull/42");
	w.me = "usr_mei";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const activity = page.getByTestId("activity");
	const merged = activity.locator('[data-kind="handoff"]').filter({ hasText: "GitHub: pull request merged" });
	await expect(merged).toBeVisible();
	await expect(merged.locator("strong").first()).toHaveText("GitHub");
	await expect(merged.getByRole("link", { name: "https://github.com/acme/payments-api/pull/42" })).toHaveAttribute("href", "https://github.com/acme/payments-api/pull/42");
	await expect(merged).not.toContainText("hk_1");
});

test("a failed check sends it back, as GitHub's", async ({ page }) => {
	const w = new World();
	const list = team(w);
	list.workflow!.stages[1]!.code_events = ["checks_failed"];
	const item = w.addItem("Refund limits", list.id, "usr_raj");
	const [build, review] = list.workflow!.stages;
	w.move(item, "usr_raj", build!, "started", "");
	w.move(item, "usr_raj", review!, "pass", "");
	w.codeMove(item, "hk_1", "checks_failed", "GitHub: check unit tests failure on https://github.com/acme/payments-api/pull/42: https://github.com/acme/payments-api/runs/7");
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	await expect(page.getByTestId("activity").locator('[data-kind="handoff"]').filter({ hasText: "GitHub: check failed, back to Build" })).toBeVisible();
	await expect(page.getByRole("group", { name: "Handed on" })).toContainText("GitHub");
});
