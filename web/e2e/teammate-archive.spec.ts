import { expect, test } from "@playwright/test";

// An external teammate's Runner card offers "Keep conversations in t10" only
// where a session archive runs, and turning it on sends archive: true.
test("an external teammate's conversations can be kept in t10", async ({ page }) => {
	let archive = false;
	let available = true;
	const patches: Record<string, unknown>[] = [];
	const automation = () => ({
		id: "au_1", name: "Code desk intake", agent: "coder", instruction: "Do the work.", state: "active", trigger: "event",
		event_kinds: ["work.assigned"], principal: "acc_code", notify_user: "usr_a", runs_per_day: 24, target: "external", archive,
	});
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const { pathname } = new URL(route.request().url());
		const method = route.request().method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me")
			return json({ user_id: "usr_a", display_name: "Ada", sign_in_name: "ada", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "admin" }] });
		if (pathname === "/api/config")
			return json({
				agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/account", unavailable_modules: [],
				modules: [{ id: "agents", api_version: 1, features: [] }, { id: "automations", api_version: 1, features: [] }, { id: "collab", api_version: 1, features: [] }],
			});
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname === "/api/modules/agents/admin/teammates/tm_1")
			return json({
				teammate: { id: "tm_1", account: "acc_code", agent: "coder", title: "Code desk", state: "active", bundle_major: 1, created_by: "usr_a", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", version: 1 },
				config: { version: 1, content: { instructions: "Fix bugs." } }, models: [], keep_tools: [],
			});
		if (pathname === "/api/modules/agents/settings")
			return json({ default_agent: "assistant", disabled_agents: [], agents: [{ name: "assistant", title: "Assistant" }, { name: "coder", title: "Coder", external: true }] });
		if (pathname === "/api/modules/automations/admin/automations" && method === "GET") return json({ automations: [automation()], runners: { au_1: 0 } });
		if (pathname === "/api/modules/automations/admin/automations/au_1") {
			if (method === "PATCH") {
				const change = route.request().postDataJSON() as Record<string, unknown>;
				patches.push(change);
				if (typeof change.archive === "boolean") archive = change.archive;
				return json(automation());
			}
			return json({ automation: automation(), firings: [], runner_key: null, runners: [], archive_available: available });
		}
		if (pathname.includes("/intake")) return json({ user_id: "acc_code", everyone: false, units: ["unit_1"], work_groups: [] });
		if (pathname.endsWith("/members")) return json({ members: [{ user_id: "usr_a", status: "active" }] });
		if (pathname.endsWith("/permission-catalog")) return json({ modules: [], unavailable: [] });
		if (pathname.endsWith("/roles")) return json({ roles: [] });
		if (pathname === "/api/modules/agents/approvals") return json({ approvals: [] });
		if (pathname === "/api/modules/automations/automations") return json({ automations: [] });
		if (pathname.startsWith("/api/modules/collab/offers")) return json({ offers: [] });
		if (pathname.startsWith("/api/modules/")) return json({ items: [], people: [], units: [], work_groups: [] });
		const rpc = route.request().headers()["agent-method"];
		return json({ jsonrpc: "2.0", id: 1, result: rpc === "session.list" ? { sessions: [] } : rpc === "agents.list" ? { agents: [{ name: "assistant" }] } : {} });
	});
	await page.goto("/t/ten_a/teammates/tm_1");
	const card = page.getByTestId("teammate-runner");
	await expect(card).toBeVisible();
	const toggle = card.getByTestId("runner-archive").getByRole("switch");
	await expect(toggle).not.toBeChecked();
	await expect(card).toContainText("Never tool results, command output or its thinking");
	await toggle.check();
	await expect(toggle).toBeChecked();
	expect(patches).toContainEqual({ archive: true });
	await toggle.uncheck();
	await expect(toggle).not.toBeChecked();
	expect(patches.at(-1)).toEqual({ archive: false });

	// Where no session archive runs, the switch isn't offered.
	available = false;
	await page.reload();
	await expect(page.getByTestId("teammate-runner")).toBeVisible();
	await expect(page.getByTestId("runner-archive")).toHaveCount(0);
});
