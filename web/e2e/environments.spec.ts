import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// Environments (运行环境), against team-fake.ts, which answers as t10-sandbox's class list, collab's item environment
// routes and t10-agent-control's hosting and secrets would: a stage names the class its work needs, a task shows the
// machine it got and its holders release it, and an external teammate is hosted by t10 or runs on someone's machine.
// See the workspace's OpenSpec change add-runtime-environments.

function team(w: World) {
	w.me = "usr_raj";
	w.people.push({ user_id: "usr_raj", display_name: "Raj" }, { user_id: "usr_mei", display_name: "Mei" });
	w.classes = [
		{ name: "macos-xcode", system: "macos", hosts: 1 },
		{ name: "linux-build", system: "linux", hosts: 0 },
	];
	const list = w.addList("Mobile", "usr_raj");
	list.members.push({ user_id: "usr_mei", role: "member", source: "manual" });
	const stage = (name: string, extra: object = {}) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_raj"], holder: "usr_raj", ...extra });
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_raj", auto_start: false, updated_by: "usr_raj", updated_at: new Date().toISOString(),
		stages: [stage("Build"), stage("Review", { on_changes: "stg_build" })],
	};
	return list;
}

test("Raj sets Build to run on macos-xcode", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Build" }).click();
	const picker = editor.getByRole("combobox", { name: "Environment of Build" });
	await expect(picker.locator("option")).toHaveText(["No machine of its own", "macos-xcode (1 machines)", "linux-build (no machine connected now)"]);
	await picker.selectOption("macos-xcode");
	await expect(editor.getByTestId("stage-environment")).toHaveText("Environment: macos-xcode");
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page).toHaveURL(/view=workflow$/);
	const saved = w.writes.findLast((write) => write.path.endsWith("/workflow"))?.body as { stages: { name: string; environment?: string }[] };
	expect(saved.stages.map((each) => each.environment)).toEqual(["macos-xcode", undefined]);
});

test("a class the deployment stopped offering shows on the stage", async ({ page }) => {
	const w = new World();
	const list = team(w);
	list.workflow!.stages[0]!.environment = "windows-vs";
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Build" }).click();
	await expect(editor.locator(".wf-panel .inline-error")).toContainText("This deployment doesn't offer the environment windows-vs");
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
	await editor.getByRole("combobox", { name: "Environment of Build" }).selectOption("");
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("collab's unknown_environment is said on save", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Build" }).click();
	await editor.getByRole("combobox", { name: "Environment of Build" }).selectOption("linux-build");
	// The class goes away between reading the list and saving.
	w.classes = w.classes.filter((each) => each.name !== "linux-build");
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor.getByRole("alert")).toContainText("stage Build names environment linux-build");
});

test("without environments the stage editor has no picker", async ({ page }) => {
	const w = new World();
	const list = team(w);
	w.classes = [];
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Build" }).click();
	await expect(editor.getByRole("region", { name: "GitHub events of Build" })).toBeVisible();
	await expect(editor.getByRole("combobox", { name: "Environment of Build" })).toHaveCount(0);
});

test("a task's holder sees its machine and releases it", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Ship the iOS build", list.id);
	item.stage = "stg_build";
	const created = new Date(Date.now() - 3600_000).toISOString();
	w.environments[item.id] = [
		{ lease: "env_1", class: "macos-xcode", state: "ready", host: "mac-1", created, ends_at: new Date(Date.now() + 86400_000).toISOString() },
		{ lease: "env_0", class: "macos-xcode", state: "released", created },
	];
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const card = page.getByTestId("task-environments");
	await expect(card.getByTestId("environment-row")).toHaveCount(1);
	await expect(card).toContainText("macos-xcode");
	await expect(card).toContainText("Ready");
	await expect(card).toContainText("On mac-1");
	await expect(card).toContainText("Deleted by");
	await card.getByRole("button", { name: "Release" }).click();
	await expect(card).toContainText("Work in progress there stops");
	await card.getByRole("button", { name: "Release" }).click();
	await expect(card).toHaveCount(0);
	expect(w.writes.some((write) => write.method === "POST" && write.path.endsWith(`/environments/env_1/release`))).toBe(true);
});

test("a member who doesn't hold the task sees its place in the queue, with no Release", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Ship the iOS build", list.id, "usr_raj");
	w.me = "usr_mei";
	w.role = "member";
	w.environments[item.id] = [{ lease: "env_2", class: "macos-xcode", state: "queued", position: 2, created: new Date().toISOString() }];
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const card = page.getByTestId("task-environments");
	await expect(card).toContainText("Waiting for a machine");
	await expect(card).toContainText("Place 2 in the queue");
	await expect(card.getByRole("button", { name: "Release" })).toHaveCount(0);
});

function hostedTeam(w: World) {
	team(w);
	w.people.push({ user_id: "acc_ios", display_name: "iOS builder", agent: true });
	w.teammates.push({ id: "tm_ios", account: "acc_ios", agent: "coder", title: "iOS builder", state: "active", bundle_major: 1, created_by: "usr_raj", created_at: "", updated_at: "", version: 1 });
	w.automations.push({ id: "aut_ios", name: "intake", agent: "coder", instruction: "", state: "active", trigger: "event", event_kinds: [], principal: "acc_ios", runs_per_day: 24, target: "external" });
}

test("an admin has t10 host a teammate, with a repository and a secret", async ({ page }) => {
	const w = new World();
	hostedTeam(w);
	await serve(page, w);
	await page.goto("/t/ten_a/teammates/tm_ios");
	const hosting = page.getByTestId("teammate-hosting");
	await expect(page.getByTestId("teammate-runner")).toBeVisible();
	await hosting.getByLabel("Hosted by t10").check();
	await expect(hosting.getByRole("button", { name: "Save" })).toBeDisabled();
	await hosting.getByLabel("Environment").selectOption("macos-xcode");
	await hosting.getByLabel("Repository").fill("https://github.com/example/app.git");
	await hosting.getByRole("button", { name: "Save" }).click();
	await expect(hosting.getByRole("button", { name: "Save" })).toHaveCount(0);
	expect(w.teammateConfig.tm_ios?.content.hosting).toEqual({ mode: "t10", class: "macos-xcode", repository: "https://github.com/example/app.git" });
	// A hosted teammate is offered no runner key.
	await expect(page.getByTestId("teammate-runner")).toHaveCount(0);

	const secrets = hosting.getByTestId("teammate-secrets");
	await secrets.getByLabel("Secret name").fill("gh_token");
	await secrets.getByLabel("Secret value").fill("not-a-real-token");
	await secrets.getByRole("button", { name: "Add" }).click();
	await expect(secrets.getByTestId("secret-row")).toContainText("GH_TOKEN");
	await expect(secrets).not.toContainText("not-a-real-token");
	await secrets.getByRole("button", { name: "Remove GH_TOKEN" }).click();
	await expect(secrets.getByTestId("secret-row")).toHaveCount(0);
});

test("a runner card says what its Mac is, and why it takes no work", async ({ page }) => {
	const w = new World();
	hostedTeam(w);
	w.runnerInfo.aut_ios = [
		{
			instance: "r1", host: "build-mac", repo: "app", agent: "claude", version: "1.4.0", parallel: 1, first_seen_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), working: [],
			os: "darwin", os_version: "15.2", arch: "arm64", xcode: "16.2", classes: ["macos-xcode"], not_ready: "Claude Code isn't signed in", sleep_risk: true,
		},
	];
	await serve(page, w);
	await page.goto("/t/ten_a/teammates/tm_ios");
	const row = page.getByTestId("runner-row");
	await expect(row.getByTestId("runner-machine")).toHaveText("macOS 15.2 · arm64 · Xcode 16.2 · Takes macos-xcode");
	await expect(row.getByTestId("runner-not-ready")).toHaveText("Not taking work: Claude Code isn't signed in");
	await expect(row.getByTestId("runner-sleep-risk")).toBeVisible();
});
