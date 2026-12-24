import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// Stage outputs, the charter, passing with outputs, hand-offs, questions and the teammate update, against team-fake.ts.

function team(w: World) {
	const list = w.addList("Payments");
	list.members.push({ user_id: "usr_p", role: "member", source: "manual" });
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: [
			{ id: "stg_build", name: "Build", holders: ["usr_a"], holder: "usr_a", outputs: { properties: { pull_request: { type: "link", title: "Pull request" } }, order: ["pull_request"], required: ["pull_request"] } },
			{ id: "stg_test", name: "Test", holders: ["usr_a"], holder: "usr_a", on_changes: "stg_build" },
			{ id: "stg_ship", name: "Ship", holders: ["usr_a"], holder: "usr_a" },
		],
	};
	return list;
}

test("an owner adds a required output, and a member reads it and the charter", async ({ page }) => {
	const w = new World();
	const list = team(w);
	list.charter = { text: "Small pull requests.", by: "usr_a", at: new Date().toISOString() };
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await page.getByRole("link", { name: "Edit workflow" }).click();
	await page.getByRole("button", { name: "Edit Test" }).click();
	await page.getByRole("button", { name: "Add an output to Test" }).click();
	await page.getByLabel("Output 1 of Test", { exact: true }).fill("Test result");
	await page.getByLabel("Kind of output 1 of Test").selectOption("choice");
	await page.getByLabel("Values of output 1 of Test").fill("passed, failed");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	// The editor is its own page, and saving goes back to the work group's workflow.
	await expect(page.locator(".wf-editor")).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/work-groups/${list.id}\\?view=workflow$`));
	const test = list.workflow?.stages[1]?.outputs;
	expect(test).toEqual({ type: "object", properties: { test_result: { type: "string", title: "Test result", enum: ["passed", "failed"] } }, order: ["test_result"], required: ["test_result"] });
	// Build's output, saved before, kept its key.
	expect(list.workflow?.stages[0]?.outputs?.order).toEqual(["pull_request"]);

	w.me = "usr_p";
	w.role = "member";
	await page.reload();
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	const summary = page.getByRole("list", { name: "Workflow" });
	await expect(summary).toContainText("Test hands on: Test result (required)");
	await expect(summary).toContainText("Build hands on: Pull request (required)");
	await expect(page.getByLabel("Charter")).toContainText("Small pull requests.");
	await expect(page.getByRole("link", { name: "Edit workflow" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Edit charter" })).toHaveCount(0);
});

test("an old link to a team or a list opens the work group, with its view kept", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	for (const old of ["teams", "lists"]) {
		await page.goto(`/t/ten_a/${old}/${list.id}?view=people`);
		await expect(page).toHaveURL(new RegExp(`/t/ten_a/work-groups/${list.id}\\?view=people$`));
		await expect(page.getByRole("heading", { name: list.name })).toBeVisible();
	}
	await page.goto("/t/ten_a/teams");
	await expect(page).toHaveURL(/\/t\/ten_a\/work-groups$/);
});

test("an owner writes the charter", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await page.getByRole("button", { name: "Write a charter" }).click();
	await page.getByRole("dialog").getByLabel("Charter").fill("Done means merged and tested.");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.locator("section.list-charter")).toContainText("Done means merged and tested.");
	expect(list.charter?.text).toBe("Done means merged and tested.");
});

test("passing a stage with outputs: a refusal shows beside its field, and the task stays", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Refund limit", list.id);
	item.stage = "stg_build";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	await page.getByRole("button", { name: "Pass to Test" }).click();
	const form = page.getByRole("form", { name: "Pass with outputs" });
	await expect(form).toContainText("Pull request *");
	// Required and left empty.
	await form.getByRole("button", { name: "Pass to Test" }).click();
	await expect(form.getByRole("alert")).toHaveText("Required");
	expect(item.stage).toBe("stg_build");
	// A value that doesn't fit.
	await form.getByLabel("Pull request *").fill("http://plain.example.com/pull/7");
	await form.getByRole("button", { name: "Pass to Test" }).click();
	await expect(form.getByRole("alert")).toHaveText("This doesn't fit the field");
	await form.getByLabel("Pull request *").fill("https://git.example.com/pay/pull/7");
	await form.getByLabel("Note for the next stage").fill("Built with a retry");
	await form.getByRole("button", { name: "Pass to Test" }).click();
	await expect(form).toHaveCount(0);
	expect(item.stage).toBe("stg_test");
	expect(w.handoffs.at(-1)?.output).toEqual({ pull_request: { url: "https://git.example.com/pay/pull/7" } });

	// The Activity shows the hand-off: the stages, the note, and the link under its field's title.
	const history = page.getByTestId("activity").locator('[data-kind="handoff"]').first();
	await expect(history).toContainText("Build → Test");
	await expect(history).toContainText("Built with a retry");
	await expect(history.locator(".handoff-output")).toContainText("Pull request");
	await expect(history.getByRole("link", { name: "https://git.example.com/pay/pull/7" })).toHaveAttribute("href", "https://git.example.com/pay/pull/7");

	// A stage with no outputs passes as before, at once.
	await page.getByRole("button", { name: "Pass to Ship" }).click();
	await expect(page.getByRole("form", { name: "Pass with outputs" })).toHaveCount(0);
	await expect.poll(() => item.stage).toBe("stg_ship");
});

test("a person answers an agent's question from Home", async ({ page }) => {
	const w = new World();
	const list = team(w);
	w.people.push({ user_id: "acc_build", display_name: "Builder", agent: true });
	const item = w.addItem("Refund limit", list.id, "acc_build");
	item.stage = "stg_build";
	item.collaborators = ["usr_a"];
	w.questions.push({ id: "qst_1", item_id: item.id, asker: "acc_build", to: "usr_a", first_to: "usr_a", question: "Is the 1,000 limit per day?", state: "open", asked_at: new Date().toISOString() });
	await serve(page, w);
	await page.goto("/t/ten_a/");
	await page.getByRole("link", { name: "A question on Refund limit waits on your answer" }).click();
	const questions = page.getByRole("region", { name: "Questions" });
	await expect(questions).toContainText("Builder is waiting on you");
	await expect(questions).toContainText("Is the 1,000 limit per day?");
	await questions.getByLabel("Your answer").fill("Per day, yes.");
	await questions.getByRole("button", { name: "Answer" }).click();
	await expect(questions).toHaveCount(0);
	expect(w.questions[0]).toMatchObject({ state: "answered", answer: "Per day, yes.", answered_by: "usr_a" });
	await page.goto("/t/ten_a/");
	await expect(page.getByRole("link", { name: "A question on Refund limit waits on your answer" })).toHaveCount(0);
});

test("a teammate made before questions is brought up to date", async ({ page }) => {
	const w = new World();
	w.people.push({ user_id: "acc_old", display_name: "Old desk", agent: true });
	w.teammates.push({ id: "tm_old", account: "acc_old", agent: "assistant", title: "Old desk", state: "active", bundle_major: 1, created_by: "usr_a", created_at: "", updated_at: "", version: 1 });
	w.intake.acc_old = { user_id: "acc_old", everyone: true, units: [], work_groups: [] };
	w.automations.push({
		id: "aut_old", name: "Old desk intake", agent: "assistant", instruction: "Read the item with work_get.", state: "active", trigger: "event",
		event_kinds: ["work.offered", "work.assigned", "work.accepted", "work.declined", "work.commented", "work_group.item_added"], principal: "acc_old", runs_per_day: 24, target: "session_per_ref",
	});
	await serve(page, w);
	await page.goto("/t/ten_a/teammates/tm_old");
	const mark = page.getByTestId("needs-update");
	await expect(mark).toBeVisible();
	await mark.getByRole("button", { name: "Update it" }).click();
	await expect(mark).toHaveCount(0);
	expect(w.automations[0]?.event_kinds).toHaveLength(11);
	expect(w.automations[0]?.event_kinds).toContain("work_group.item_added");
	expect(w.automations[0]?.event_kinds).toContain("work.agent_stalled");
	expect(w.automations[0]?.event_kinds).toContain("work.signal_added");
	expect(w.automations[0]?.instruction).toContain("work_brief");
});

test("a work group in one look: the board, a task's hand-off, Home's turn and who does what", async ({ page }) => {
	const w = new World();
	w.people.push({ user_id: "acc_build", display_name: "Builder", agent: true });
	const list = team(w);
	list.members.push({ user_id: "acc_build", role: "member", source: "manual" });
	const build = list.workflow!.stages[0]!;
	build.holders = ["acc_build"];
	build.holder = "acc_build";
	w.teammates.push({ id: "tm_build", account: "acc_build", agent: "coder", title: "Builder", state: "active", bundle_major: 1, created_by: "usr_a", created_at: "", updated_at: "", version: 1 });
	w.automations.push({ id: "aut_build", name: "Builder intake", agent: "coder", instruction: "", state: "active", trigger: "event", event_kinds: [], principal: "acc_build", runs_per_day: 24, target: "external" });
	w.intake.acc_build = { user_id: "acc_build", everyone: false, units: [], work_groups: [list.id] };
	const item = w.addItem("Refund limit", list.id, "acc_build");
	w.move(item, "usr_a", build, "started", "");
	w.move(item, "acc_build", list.workflow!.stages[1], "pass", "Capped per day.", { pull_request: { url: "https://git.example.com/pay/pull/7" } });
	w.addItem("Idea", list.id, "usr_a");
	await serve(page, w);

	// Home: the task reached a stage Ada holds, so it's her turn.
	await page.goto("/t/ten_a/");
	await page.getByRole("link", { name: "Your turn on Refund limit" }).click();
	// The task: who handed it on, at the top, in one line; its note and outputs are in the Activity.
	const handed = page.getByRole("group", { name: "Handed on" });
	await expect(handed).toContainText("Builder");
	await expect(handed).toContainText("passed Build");
	await expect(handed).not.toContainText("Capped per day.");
	await handed.getByRole("button", { name: "Show in Activity" }).click();
	const move = page.getByTestId("activity").locator(".timeline-entry.move.pass");
	await expect(move).toContainText("Capped per day.");
	await expect(move.getByRole("link", { name: "https://git.example.com/pay/pull/7" })).toBeVisible();
	// On a stage, the stage is the task's status: no To do, and cancelling is its own action.
	await expect(page.locator(".stage-now-name")).toHaveText("Test");
	await expect(page.getByRole("combobox", { name: "Status" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Cancel task" })).toBeVisible();

	// The board: a column per stage, Build without a runner, and a card dragged to another stage.
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	const board = page.getByRole("region", { name: "Board" });
	await expect(board.getByRole("region", { name: "Build" })).toContainText("No runner");
	await expect(board.getByRole("region", { name: "Test" })).toContainText("Refund limit");
	await board.getByRole("link", { name: "Refund limit" }).dragTo(board.getByRole("region", { name: "Ship" }));
	await expect.poll(() => item.stage).toBe("stg_ship");
	await expect(board.getByRole("region", { name: "Ship" })).toContainText("Refund limit");
	// Ada holds Ship, which owes nothing, so she finishes it from the card.
	await board.getByRole("region", { name: "Ship" }).getByRole("button", { name: "Finish: mark done" }).click();
	await expect.poll(() => item.status).toBe("done");

	// People: who leads, who holds what, and the agent's runner with a way to set it up.
	await page.getByRole("tab", { name: /People/ }).click();
	const people = page.getByRole("region", { name: "People" });
	await expect(people).toContainText("Leads");
	await expect(people).toContainText("Holds Build");
	await expect(people).toContainText("No runner");
	await people.getByRole("link", { name: "Set up" }).click();
	await expect(page.getByTestId("teammate-teams")).toContainText("Payments");
	await expect(page.getByTestId("teammate-teams")).toContainText("Holds Build");
});

test("an agent that stopped without acting is shown from collab's mark, on Home too, and a nudge wakes it", async ({ page }) => {
	const w = new World();
	w.people.push({ user_id: "acc_build", display_name: "Builder", agent: true }, { user_id: "acc_rev", display_name: "Reviewer", agent: true });
	const list = team(w);
	for (const id of ["acc_build", "acc_rev"]) {
		list.members.push({ user_id: id, role: "member", source: "manual" });
		w.intake[id] = { user_id: id, everyone: false, units: [], work_groups: [list.id] };
	}
	const [build, test] = list.workflow!.stages as [NonNullable<typeof list.workflow>["stages"][number], NonNullable<typeof list.workflow>["stages"][number]];
	build.holders = ["acc_build"];
	test.holders = ["acc_rev"];
	w.teammates.push({ id: "tm_build", account: "acc_build", agent: "coder", title: "Builder", state: "active", bundle_major: 1, created_by: "usr_a", created_at: "", updated_at: "", version: 1 });
	const stuck = w.addItem("Refund limit", list.id);
	w.move(stuck, "usr_a", build, "started", "");
	const busy = w.addItem("Card expiry", list.id);
	w.move(busy, "usr_a", test, "started", "");
	w.working[busy.id] = [{ user_id: "acc_rev", since: new Date().toISOString() }];
	// Collab marked Builder stalled and told Ada, the workflow's lead; she isn't a tenant admin, so reads no runs.
	w.role = "member";
	w.stall(stuck, "acc_build", "usr_a");
	await serve(page, w);
	const runReads: string[] = [];
	page.on("request", (request) => {
		if (request.url().includes("/api/modules/automations/firings")) runReads.push(request.url());
	});

	// Home lists it under Needs you.
	await page.goto("/t/ten_a/");
	await expect(page.getByTestId("home-stalled")).toContainText("Builder stopped without acting on Refund limit");

	// The board says which agent is working and which stopped, and lists the stopped one above the columns, without
	// reading any runs.
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	const board = page.getByRole("region", { name: "Board" });
	await expect(board.getByRole("region", { name: "Build" })).toContainText("Stopped without acting");
	await expect(board.getByRole("region", { name: "Test" })).toContainText("Working");
	const attention = page.getByRole("region", { name: "Needs a person" });
	await expect(attention).toContainText("Refund limit");
	await expect(attention).toContainText("Builder stopped without acting");
	await expect(attention).not.toContainText("Card expiry");
	expect(runReads).toEqual([]);

	// The task says so, and a nudge is a comment that mentions the agent, which wakes it.
	await attention.getByRole("link", { name: "Refund limit" }).click();
	await expect(page.getByRole("status").filter({ hasText: "Builder stopped without acting" })).toBeVisible();
	await page.getByRole("button", { name: "Nudge Builder" }).click();
	await page.getByLabel("What should Builder do now?").fill("Rebase on main and pass it on.");
	await page.getByRole("button", { name: "Wake Builder" }).click();
	await expect.poll(() => w.writes.find((write) => write.path.endsWith(`/work-items/${stuck.id}/comments`))?.body).toEqual({ body: "@Builder Rebase on main and pass it on.", mentions: ["acc_build"] });
	await expect(page.getByText("Builder stopped without acting")).toHaveCount(0);

	// Its page lists what it holds now.
	w.role = "admin";
	await page.goto("/t/ten_a/teammates/tm_build");
	await expect(page.getByRole("list", { name: "What it holds now" })).toContainText("Refund limit");
});

test("a person stops an agent's run while it works, and the task says who stopped it", async ({ page }) => {
	const w = new World();
	w.people.push({ user_id: "acc_build", display_name: "Builder", agent: true });
	const list = team(w);
	list.members.push({ user_id: "acc_build", role: "member", source: "manual" });
	w.intake.acc_build = { user_id: "acc_build", everyone: false, units: [], work_groups: [list.id] };
	list.workflow!.stages[0]!.holders = ["acc_build"];
	const item = w.addItem("Refund limit", list.id);
	w.move(item, "usr_a", list.workflow!.stages[0]!, "started", "");
	const at = new Date(Date.now() - 2 * 60_000).toISOString();
	w.working[item.id] = [{ user_id: "acc_build", since: at }];
	w.runs.push({ id: "fir_go", ref: `collab:work_item:${item.id}`, principal: "acc_build", state: "running", scheduled_for: at, finished_at: null, automation_name: "Builder intake" });
	await serve(page, w);

	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const row = page.getByRole("status").filter({ hasText: "Builder is working on it" });
	await row.getByRole("button", { name: "Stop the run" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("can't pass the task on meanwhile");
	await dialog.getByRole("button", { name: "Stop the run" }).click();
	await expect.poll(() => w.writes.some((write) => write.method === "POST" && write.path === "/api/modules/automations/firings/fir_go/stop")).toBe(true);
	// It reads as stopped by the person, not a failure, and can be nudged to carry on.
	w.working[item.id] = [];
	await page.reload();
	await expect(page.getByRole("status").filter({ hasText: "stopped Builder's run" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Nudge Builder" })).toBeVisible();
	await expect(page.getByTestId("agent-runs")).toContainText("Stopped by");
});
