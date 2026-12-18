import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// A workflow that branches either/or: drawn as a graph, a task on it, passing along a way, and setting ways in the editor.

const names = ["Triage", "Fix", "Design", "Build", "Review", "Ship"];

function team(w: World, branched = true) {
	const list = w.addList("Payments");
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: names.map((name) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_a"], holder: "usr_a" })),
	};
	const [triage, fix] = list.workflow.stages;
	if (branched && triage !== undefined && fix !== undefined) {
		triage.next = [{ stage: "stg_fix", when: "it's a bug" }, { stage: "stg_design", when: "it's a feature" }];
		fix.next = [{ stage: "stg_review" }];
	}
	return list;
}

test("a branching workflow is drawn as a graph, with each way labelled", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	const flow = page.locator(".flow.branched");
	await expect(flow).toBeVisible();
	const box = async (name: string) => (await flow.locator(`[data-flow="stg_${name}"]`).boundingBox())!;
	// Fix and Design share a column, in two rows; Review is to the right of both Fix and Build.
	const fix = await box("fix");
	const design = await box("design");
	expect(Math.abs(fix.x - design.x)).toBeLessThan(2);
	expect(design.y).toBeGreaterThan(fix.y + fix.height / 2);
	const review = await box("review");
	const build = await box("build");
	expect(review.x).toBeGreaterThan(build.x + build.width);
	await expect(flow.locator(".flow-way")).toHaveText(["it's a bug", "it's a feature"]);
	// One line into Fix and Design each, two into Review: Triage's two, Fix's, Design's, Build's, and the start and done.
	await expect(flow.locator(".flow-lines path")).toHaveCount(8);
	// No line runs through a stage: every point along every line is outside every card.
	const crossings = await flow.evaluate((root) => {
		const cards = [...root.querySelectorAll(".flow-node")].map((card) => card.getBoundingClientRect());
		const svg = root.querySelector("svg.flow-lines")!.getBoundingClientRect();
		const hits: string[] = [];
		for (const line of root.querySelectorAll<SVGPathElement>(".flow-lines path")) {
			for (let at = 0; at < line.getTotalLength(); at += 4) {
				const point = line.getPointAtLength(at);
				const x = svg.left + point.x;
				const y = svg.top + point.y;
				if (cards.some((card) => x > card.left + 3 && x < card.right - 3 && y > card.top + 3 && y < card.bottom - 3)) hits.push(`${x},${y}`);
			}
		}
		return hits;
	});
	expect(crossings).toEqual([]);
});

test("the editor is its own page, and Cancel goes back to the work group's workflow", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}?view=workflow`);
	await page.getByRole("link", { name: "Edit workflow" }).click();
	await expect(page).toHaveURL(new RegExp(`/work-groups/${list.id}/workflow$`));
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(page.locator(".wf-editor .flow.branched")).toBeVisible();
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(page).toHaveURL(new RegExp(`/work-groups/${list.id}\\?view=workflow$`));
	await expect(page.locator(".flow.branched")).toBeVisible();
});

test("a line workflow looks as before", async ({ page }) => {
	const w = new World();
	const list = team(w, false);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await expect(page.locator(".flow")).toBeVisible();
	await expect(page.locator(".flow.branched")).toHaveCount(0);
	await expect(page.locator(".flow-arrow svg")).toHaveCount(names.length + 1);
	const tops = await page.locator(".flow-node").evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
	expect(new Set(tops).size).toBe(1);
});

test("a task on a branching workflow shows its stage by the diagram's columns", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Refund export", list.id);
	item.stage = "stg_build";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	await expect(page.locator(".stage-now")).toContainText("Stage 3 of 5");
	await expect(page.locator(".stage-now")).toContainText("Build");
	const flow = page.locator(".task-workflow .flow");
	await expect(flow.locator(".flow-node.current")).toHaveCount(1);
	await expect(flow.locator('.flow-node.current[data-flow="stg_build"]')).toHaveCount(1);
	await expect(flow.locator(".flow-node.passed, .flow-node.ahead")).toHaveCount(0);
});

test("the holder passes along a way, and the history says which", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Refund export", list.id);
	item.stage = "stg_triage";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const actions = page.locator(".task-workflow > .row-actions");
	await expect(actions.getByRole("button", { name: /^Pass to Fix/ })).toContainText("it's a bug");
	await actions.getByRole("button", { name: /^Pass to Design/ }).click();
	await expect.poll(() => item.stage).toBe("stg_design");
	expect(w.writes.at(-1)?.body).toMatchObject({ result: "pass", to: "stg_design" });
	await expect(page.locator(".stage-now")).toContainText("Design");
	await expect(page.locator(".task-activity")).toContainText("Triage → Design · it's a feature");
});

test("an owner adds the bug way in the editor, and the diagram shows the branch", async ({ page }) => {
	const w = new World();
	const list = team(w, false);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await page.getByRole("link", { name: "Edit workflow" }).click();
	const dialog = page.locator(".wf-editor");
	await dialog.getByRole("button", { name: "Edit Triage" }).click();
	// One way, to the next stage, until the holder is given a choice: then a second way to the next stage not yet taken.
	await expect(dialog.locator(".wf-route")).toContainText("When it passes, it goes to");
	await expect(dialog.getByLabel("Way 1 of Triage", { exact: true })).toHaveValue("stg_fix");
	await dialog.getByRole("button", { name: "Let its holder choose between ways" }).click();
	await expect(dialog.getByLabel("Way 2 of Triage", { exact: true })).toHaveValue("stg_design");
	await dialog.getByLabel("When to take way 1 of Triage").fill("it's a bug");
	// Two ways, one without a when: a problem until it has one.
	await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
	await dialog.getByLabel("When to take way 2 of Triage").fill("it's a feature");
	// Fix still goes on to Design by order, which a bug shouldn't: send it to Review.
	await dialog.getByRole("button", { name: "Edit Fix" }).click();
	await dialog.getByLabel("Way 1 of Fix", { exact: true }).selectOption({ label: "Review" });
	await expect(dialog.locator(".flow.branched .flow-way")).toHaveText(["it's a bug", "it's a feature"]);
	// A way's label on the canvas opens the stage it leaves from.
	await dialog.locator(".flow-way", { hasText: "it's a feature" }).click();
	await expect(dialog.getByLabel("When to take way 2 of Triage")).toHaveValue("it's a feature");
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	expect(list.workflow?.stages[0]?.next).toEqual([{ stage: "stg_fix", when: "it's a bug" }, { stage: "stg_design", when: "it's a feature" }]);
	expect(list.workflow?.stages[1]?.next).toEqual([{ stage: "stg_review" }]);
	await expect(page.locator(".flow.branched")).toBeVisible();
});

test("a stage nothing passes to is a problem before saving", async ({ page }) => {
	const w = new World();
	const list = w.addList("Payments");
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: ["A", "B", "C"].map((name) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_a"], holder: "usr_a" })),
	};
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await page.getByRole("link", { name: "Edit workflow" }).click();
	const dialog = page.locator(".wf-editor");
	await dialog.getByRole("button", { name: "Edit A" }).click();
	await dialog.getByLabel("Way 1 of A", { exact: true }).selectOption({ label: "C" });
	await dialog.getByRole("button", { name: "Edit B" }).click();
	await expect(dialog.getByRole("status")).toContainText("Nothing passes to this stage");
	await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

test("going back to one way to the next stage saves no ways", async ({ page }) => {
	const w = new World();
	const list = team(w);
	// Fix goes on in order, so Design stays reached from Fix when Triage's way to it goes.
	delete list.workflow?.stages[1]?.next;
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await page.getByRole("link", { name: "Edit workflow" }).click();
	const dialog = page.locator(".wf-editor");
	await dialog.getByRole("button", { name: "Edit Triage" }).click();
	await expect(dialog.locator(".wf-route")).toContainText("its holder picks one of these ways");
	await dialog.getByRole("button", { name: "Remove way 2 of Triage" }).click();
	await expect(dialog.locator(".wf-route")).toContainText("When it passes, it goes to");
	await dialog.getByRole("button", { name: "Edit Review" }).click();
	await dialog.getByLabel("Where Review sends changes back to").selectOption({ label: "Build" });
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	expect(list.workflow?.stages[0]?.next).toBeUndefined();
	expect(list.workflow?.stages[4]?.on_changes).toBe("stg_build");
});

test("ways back on a branching workflow run from under their stage to under the earlier one, and no line crosses a card", async ({ page }) => {
	const w = new World();
	const list = w.addList("sdlc");
	const stage = (name: string, more = {}) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_a"], holder: "usr_a", guide: "Make the change with tests, and open a pull request on the item's branch.", ...more });
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: true, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: [
			stage("Build"),
			stage("Review", { on_changes: "stg_build", next: [{ stage: "stg_test", when: "it's working" }, { stage: "stg_approve", when: "it's not working" }] }),
			stage("Test", { on_changes: "stg_build", skip_when: "Only docs changed" }),
			stage("Approve"),
		],
	};
	await serve(page, w);
	if (process.env.SHOT_DIR !== undefined) await page.setViewportSize({ width: 1700, height: 900 });
	await page.goto(`/t/ten_a/work-groups/${list.id}?view=workflow`);
	const flow = page.locator(".flow.branched");
	await expect(flow.locator(".flow-lines path.back")).toHaveCount(2);
	await expect(flow.locator(".flow-back-way")).toHaveText(["Review sends changes back to Build", "Test sends changes back to Build"]);
	if (process.env.SHOT_DIR !== undefined) await flow.screenshot({ path: `${process.env.SHOT_DIR}/sdlc.png` });
	const found = await flow.evaluate((root) => {
		const cards = new Map([...root.querySelectorAll<HTMLElement>(".flow-node")].map((card) => [card.dataset.flow ?? "", card.getBoundingClientRect()]));
		const svg = root.querySelector("svg.flow-lines")!.getBoundingClientRect();
		const hits: string[] = [];
		const ends: number[][] = [];
		for (const line of root.querySelectorAll<SVGPathElement>(".flow-lines path")) {
			for (let at = 0; at < line.getTotalLength(); at += 4) {
				const point = line.getPointAtLength(at);
				const x = svg.left + point.x;
				const y = svg.top + point.y;
				if ([...cards.values()].some((card) => x > card.left + 3 && x < card.right - 3 && y > card.top + 3 && y < card.bottom - 3)) hits.push(`${x},${y}`);
			}
			if (line.classList.contains("back")) {
				const start = line.getPointAtLength(0);
				ends.push([svg.top + start.y]);
			}
		}
		return { hits, starts: ends.map(([y]) => y), bottoms: [cards.get("stg_review")!.bottom, cards.get("stg_test")!.bottom] };
	});
	expect(found.hits).toEqual([]);
	// Each way back starts right under its own card, not in a lane floating below.
	found.starts.forEach((y, i) => expect(Math.abs((y ?? 0) - (found.bottoms[i] ?? 0))).toBeLessThan(4));
});

test("the editor flags a stage that would cross into another way, and sends it to where the ways meet", async ({ page }) => {
	const w = new World();
	const list = team(w);
	// Fix has no way of its own, so by order it would pass to Design, the feature way.
	delete list.workflow?.stages[1]?.next;
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "1 to check" }).click();
	const note = editor.getByRole("note");
	await expect(note).toContainText("Design is on another way from Triage, so tasks from Fix would cross over to it.");
	if (process.env.SHOT_DIR !== undefined) await page.screenshot({ path: `${process.env.SHOT_DIR}/crossing.png` });
	// A warning, not a problem: Save stays on.
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
	await note.getByRole("button", { name: "Go to Review" }).click();
	await expect(editor.getByRole("note")).toHaveCount(0);
	await expect(editor.getByLabel("Way 1 of Fix", { exact: true })).toHaveValue("stg_review");
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toHaveCount(0);
	expect(list.workflow?.stages[1]?.next).toEqual([{ stage: "stg_review" }]);
});

test("keeping a crossing on purpose saves it as Fix's way, and the warning goes", async ({ page }) => {
	const w = new World();
	const list = team(w);
	delete list.workflow?.stages[1]?.next;
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}/workflow`);
	const editor = page.locator(".wf-editor");
	await editor.getByRole("button", { name: "Edit Fix" }).click();
	await editor.getByRole("note").getByRole("button", { name: "Keep going to Design" }).click();
	await expect(editor.getByRole("button", { name: "1 to check" })).toHaveCount(0);
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toHaveCount(0);
	expect(list.workflow?.stages[1]?.next).toEqual([{ stage: "stg_design" }]);
});
