import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// A work group's signals, against team-fake.ts, which keeps kinds, triggers, webhooks and what waits as collab does: an
// owner writes a "Start a task when…" rule with a new kind and tests it, a teammate's finding starts a task that says where
// it came from, and what no rule takes waits under Findings. See t10-collab's docs/signals.md.

function team(w: World) {
	w.me = "usr_raj";
	w.people.push({ user_id: "usr_raj", display_name: "Raj" }, { user_id: "usr_mei", display_name: "Mei" }, { user_id: "acc_rev", display_name: "Reviewer", agent: true });
	const list = w.addList("Payments", "usr_raj");
	list.members.push({ user_id: "usr_mei", role: "member", source: "manual" }, { user_id: "acc_rev", role: "member", source: "manual" });
	const stage = (name: string, holder: string) => ({ id: `stg_${name.toLowerCase()}`, name, holders: [holder], holder });
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_raj", auto_start: false, updated_by: "usr_raj", updated_at: new Date().toISOString(),
		stages: [stage("Build", "usr_mei"), stage("Review", "acc_rev")],
	};
	return list;
}

test("Raj writes a rule with a new kind, tests it, and a finding starts a task", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const refund = w.addItem("Refund limit", list.id, "acc_rev");
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}?view=workflow`);
	const card = page.getByRole("region", { name: "Start a task when…" });
	await expect(card).toContainText("No rules yet");
	await card.getByRole("button", { name: "Add a rule" }).click();

	const editor = page.getByRole("dialog", { name: "Add a rule" });
	await editor.getByLabel("Name", { exact: true }).fill("Fix vulnerable dependencies");
	// With no kind yet, the editor makes one in place: its name, when to report it, and a field.
	const kind = editor.getByTestId("new-kind");
	await kind.getByLabel("What it's called").fill("Vulnerable dependency");
	await kind.getByLabel("Teammates report it when…").fill("a dependency you read has a known vulnerability");
	await kind.getByLabel("Field 1", { exact: true }).fill("Package");
	await kind.getByLabel("Says what it's about").check();
	await editor.getByLabel("Title").fill("Upgrade {package}");
	await editor.getByRole("button", { name: "Add the rule" }).click();

	expect(w.kinds).toMatchObject([{ name: "vulnerable_dependency", report_when: "a dependency you read has a known vulnerability", key_fields: ["package"] }]);
	expect(w.triggers).toMatchObject([{ name: "Fix vulnerable dependencies", source_kind: "report", source: "vulnerable_dependency", title: "Upgrade {package}", mode: "start", per_day: 20 }]);

	// Saved, it can be sent a test, which says the task a sample would start and makes none.
	const sample = editor.getByTestId("trigger-test");
	await sample.getByLabel("Package").fill("lodash");
	await sample.getByRole("button", { name: "Send a test" }).click();
	await expect(editor.getByTestId("trigger-tested")).toHaveText("It would start: “Upgrade lodash” at Build held by Mei");
	expect(w.items).toHaveLength(1);
	await editor.getByRole("button", { name: "Close" }).click();

	const row = card.getByTestId("trigger");
	await expect(row).toContainText("A teammate reports Vulnerable dependency");
	await expect(row).toContainText("Starts a task · at most 20 a day");
	await expect(row.getByTestId("trigger-latest")).toHaveText("Latest: Nothing has matched yet");

	// The reviewer finds one while on another task: the rule starts a task, which says where it came from.
	const signal = w.report(list, "acc_rev", "vulnerable_dependency", "lodash 4.17.20 has a prototype pollution flaw", { package: "lodash" }, refund);
	await page.reload();
	await expect(card.getByTestId("trigger-latest")).toHaveText("Latest: Started a task");
	await page.goto(`/t/ten_a/tasks/${signal.item_id}`);
	await expect(page.getByLabel("Title")).toHaveValue("Upgrade lodash");
	const origin = page.getByTestId("task-origin");
	await expect(origin).toContainText("Started from a finding by Reviewer");
	await expect(origin.getByRole("link", { name: "Refund limit" })).toHaveAttribute("href", new RegExp(`/tasks/${refund.id}$`));
	// The task it was found on keeps the report in its Activity.
	await page.goto(`/t/ten_a/tasks/${refund.id}`);
	await expect(page.getByText("Reported a finding (vulnerable_dependency): it started a task")).toBeVisible();
});

test("what no rule takes waits under Findings, for an owner to start, keep starting, or dismiss", async ({ page }) => {
	const w = new World();
	const list = team(w);
	w.kinds.push({ name: "leaked_secret", work_group_id: list.id, title: "Leaked secret", report_when: "a secret is in the code", fields: {}, key_fields: [], open_to_org: false });
	w.kinds.push({ name: "flaky_test", work_group_id: list.id, title: "Flaky test", report_when: "a test fails and passes on the same code", fields: {}, key_fields: [], open_to_org: false });
	w.report(list, "acc_rev", "leaked_secret", "An API key is committed in config.yaml");
	w.report(list, "acc_rev", "flaky_test", "checkout_test fails one run in five");
	w.report(list, "acc_rev", "flaky_test", "refund_test times out now and then");
	await serve(page, w);

	// Home tells the owner, and leads to the tab.
	await page.goto("/t/ten_a/");
	await page.getByTestId("home-findings").getByRole("link", { name: "3 findings wait for you on Payments" }).click();
	await expect(page.getByRole("tab", { name: "Findings 3" })).toHaveAttribute("aria-selected", "true");
	const findings = page.getByRole("region", { name: "Findings" });
	await expect(findings.getByTestId("finding-group")).toHaveCount(2);
	await expect(findings.getByTestId("finding").first()).toContainText("No rule matches it");
	await expect(findings.getByTestId("finding").first()).toContainText("from Reviewer");

	// One kind is set aside at once.
	const flaky = findings.getByTestId("finding-group").filter({ hasText: "Flaky test" });
	await flaky.getByRole("button", { name: "Dismiss all" }).click();
	await expect(findings.getByTestId("finding-group")).toHaveCount(1);

	// The other becomes a rule, which starts this one.
	await findings.getByRole("button", { name: "Always start a task for this kind" }).click();
	await expect(findings).toContainText("Nothing waits here.");
	expect(w.triggers).toMatchObject([{ source_kind: "report", source: "leaked_secret", title: "{summary}" }]);
	expect(w.items.map((item) => item.title)).toEqual(["An API key is committed in config.yaml"]);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await expect(page.getByRole("region", { name: "Start a task when…" }).getByTestId("trigger-latest")).toHaveText("Latest: Started a task");
});

test("Raj adds a webhook beside the GitHub hooks, and Mei reads the rules without changing them", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}?view=workflow`);
	const connections = page.getByRole("region", { name: "Connections" });
	await expect(connections.getByRole("region", { name: "Code host" })).toBeVisible();
	const hooks = connections.getByRole("region", { name: "Webhooks" });
	await hooks.getByLabel("Name of the webhook").fill("Sentry");
	await hooks.getByLabel("Where the body says what it's about").fill("issue.id");
	await hooks.getByRole("button", { name: "Add a webhook" }).click();
	const added = hooks.getByTestId("signal-hook-added");
	await expect(added.getByTestId("signal-hook-url")).toHaveText(new RegExp(`^https?://[^/]+/hooks/v1/signals/${w.signalHooks[0]?.id}$`));
	await expect(added.getByTestId("signal-hook-secret")).toHaveText("e".repeat(64));
	await expect(added).toContainText("won't be shown again");
	await expect(added).toContainText("Authorization: Bearer");
	expect(w.signalHooks).toMatchObject([{ name: "Sentry", shape: "any", key_path: "issue.id" }]);
	await page.reload();
	await expect(hooks.getByTestId("signal-hook")).toContainText("Sentry");
	await expect(hooks.getByTestId("signal-hook-secret")).toHaveCount(0);

	// A plain member reads the work group's rules, and has no way to change them or to see its connections.
	w.kinds.push({ name: "leaked_secret", work_group_id: list.id, title: "Leaked secret", report_when: "", fields: {}, key_fields: [], open_to_org: false });
	w.triggers.push({ id: "trg_1", work_group_id: list.id, position: 1, name: "Rotate leaked secrets", source_kind: "report", source: "leaked_secret", match: [], title: "", stage: "", priority: "high", mode: "ask", per_day: 5, state: "active" });
	w.me = "usr_mei";
	w.role = "member";
	await page.reload();
	const card = page.getByRole("region", { name: "Start a task when…" });
	await expect(card.getByTestId("trigger")).toContainText("Asks an owner before starting a task · at most 5 a day");
	await expect(card.getByRole("button")).toHaveCount(0);
	await expect(page.getByRole("region", { name: "Connections" })).toHaveCount(0);
});
