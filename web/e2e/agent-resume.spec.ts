import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// How an agent's run ended, from collab's mark alone, and Resume, against team-fake.ts (add-agent-run-resume).

function team(w: World) {
	w.people.push({ user_id: "acc_build", display_name: "Builder", agent: true }, { user_id: "usr_b", display_name: "Ben" });
	const list = w.addList("Payments");
	list.members.push({ user_id: "acc_build", role: "member", source: "manual" }, { user_id: "usr_b", role: "member", source: "manual" });
	w.intake.acc_build = { user_id: "acc_build", everyone: false, units: [], work_groups: [list.id] };
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: [
			{ id: "stg_build", name: "Build", holders: ["acc_build"], holder: "acc_build" },
			{ id: "stg_ship", name: "Ship", holders: ["usr_a"], holder: "usr_a" },
		],
	};
	w.teammates.push({ id: "tm_build", account: "acc_build", agent: "assistant", title: "Builder", state: "active", bundle_major: 1, created_by: "usr_a", created_at: "", updated_at: "", version: 1 });
	return list;
}

test("a stopped run shows on the board and Home without run reads, and Resume wakes the agent with no comment", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Refund limit", list.id);
	w.move(item, "usr_a", list.workflow!.stages[0], "started", "");
	// Ada (usr_a, the signed-in member) stopped Builder's run, so the mark names her and told nobody.
	w.role = "member";
	w.stall(item, "acc_build", "usr_a", { state: "stopped", stopped_by: "usr_a" });
	await serve(page, w);
	const runReads: string[] = [];
	page.on("request", (request) => {
		if (request.url().includes("/api/modules/automations/firings")) runReads.push(request.url());
	});

	await page.goto("/t/ten_a/");
	await expect(page.getByTestId("home-stalled")).toContainText("You stopped Builder on Refund limit");

	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	const board = page.getByRole("region", { name: "Board" });
	await expect(board.getByRole("region", { name: "Build" })).toContainText("Stopped");
	expect(runReads).toEqual([]);

	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const row = page.getByRole("status").filter({ hasText: "stopped Builder's run" });
	await expect(row).toBeVisible();
	await row.getByRole("button", { name: "Resume Builder" }).click();
	await expect.poll(() => w.writes.find((write) => write.path.endsWith(`/work-items/${item.id}/resume`))?.body).toEqual({ agent: "acc_build" });
	expect(w.writes.some((write) => write.path.endsWith("/comments"))).toBe(false);
	await expect(page.getByText("stopped Builder's run")).toHaveCount(0);
	await expect(page.getByTestId("activity")).toContainText("Resumed an agent teammate · Builder");
});

test("a failed or skipped run says why, and Resume is offered only when it can work", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const stage = list.workflow!.stages[0];
	const failed = w.addItem("Card expiry", list.id);
	w.move(failed, "usr_a", stage, "started", "");
	w.stall(failed, "acc_build", "usr_a", { state: "failed", reason: "time_limit" });
	const consent = w.addItem("Chargebacks", list.id);
	w.move(consent, "usr_a", stage, "started", "");
	w.stall(consent, "acc_build", "usr_a", { state: "failed", reason: "consent_ended" });
	const daily = w.addItem("Payouts", list.id);
	w.move(daily, "usr_a", stage, "started", "");
	w.stall(daily, "acc_build", "usr_a", { state: "skipped", reason: "daily_limit" });
	await serve(page, w);

	await page.goto("/t/ten_a/");
	await expect(page.getByTestId("home-stalled").filter({ hasText: "Card expiry" })).toContainText("Builder's run failed on Card expiry");
	await expect(page.getByTestId("home-stalled").filter({ hasText: "Payouts" })).toContainText("Builder's run was skipped on Payouts");

	await page.goto(`/t/ten_a/tasks/${failed.id}`);
	const ran = page.getByRole("status").filter({ hasText: "Builder's run failed: it ran too long" });
	await expect(ran).toBeVisible();
	await expect(ran.getByRole("button", { name: "Resume Builder" })).toBeVisible();

	await page.goto(`/t/ten_a/tasks/${consent.id}`);
	const ended = page.getByRole("status").filter({ hasText: "its permission to run has ended" });
	await expect(ended).toBeVisible();
	await expect(ended.getByRole("button", { name: "Resume Builder" })).toHaveCount(0);
	await expect(ended.getByRole("link", { name: "Reconnect it" })).toHaveAttribute("href", /teammates\/tm_build$/);

	await page.goto(`/t/ten_a/tasks/${daily.id}`);
	const used = page.getByRole("status").filter({ hasText: "it has used today's runs" });
	await expect(used).toContainText("a resume waits until tomorrow");
	await expect(used.getByRole("button", { name: "Resume Builder" })).toHaveCount(0);
	await expect(used.getByRole("button", { name: "Nudge Builder" })).toBeVisible();
});
