import { expect, type Page, type Route, test } from "@playwright/test";

// A teammate's page with mocked services: what it can do and why not, its draft and publish, and a try as itself that
// says it's simulated. See the workspace's openspec change improve-agent-setup.

type Calls = { drafts: unknown[]; publishes: unknown[]; tests: unknown[]; patches: unknown[] };

const TOOLS = [
	{ name: "work_search", server: "collab", tool: "work_search", description: "Search tasks", owner: "collab" },
	{ name: "work_accept", server: "collab", tool: "work_accept", description: "Accept offered work", owner: "collab" },
	{ name: "work_delete", server: "collab", tool: "work_delete", description: "Delete a task", owner: "collab" },
	{ name: "crm_lead_update", server: "crm", tool: "lead_update", description: "Update a lead", owner: "crm" },
	{ name: "mail_send", server: "mail", tool: "send", description: "Send mail", owner: "mail" },
	{ name: "load_skill", server: "", tool: "load_skill", description: "Load a skill", owner: null },
];

async function mock(page: Page, calls: Calls) {
	let draft: unknown = null;
	const published = { instructions: "Qualify leads.", tools: { mode: "allow", on: ["collab:work_search", "crm:lead_update", "mail:send"] } };
	const teammate = () => ({
		teammate: { id: "tm_1", account: "acc_lead", agent: "ti", title: "Lead desk", description: "Qualifies inbound leads.", state: "active", bundle_major: 0, created_by: "usr_a", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", version: 2 },
		config: { agent: "ti", version: 2, digest: "d", content: published, updated_by: "usr_a", updated_at: "2026-12-01T00:00:00Z" },
		draft,
		models: [],
		keep_tools: [],
		teammate_keep_tools: ["collab:work_accept"],
	});
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route: Route) => {
		const { pathname } = new URL(route.request().url());
		const method = route.request().method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_a", display_name: "Ada", sign_in_name: "ada", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "admin" }] });
		if (pathname === "/api/config")
			return json({
				agents: ["ti"], profiles: ["chat"], voice: false, account_url: "http://auth.test/account", unavailable_modules: [],
				modules: [{ id: "agents", api_version: 1, features: [] }, { id: "automations", api_version: 1, features: [] }, { id: "collab", api_version: 1, features: [] }],
			});
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname === "/api/modules/agents/admin/teammates") return json({ teammates: [teammate().teammate] });
		if (pathname === "/api/modules/agents/admin/teammates/tm_1") {
			if (method === "PATCH") {
				calls.patches.push(route.request().postDataJSON());
				return json(teammate().teammate);
			}
			return json(teammate());
		}
		if (pathname === "/api/modules/agents/admin/teammates/tm_1/config/draft") {
			if (method === "PUT") {
				const body = route.request().postDataJSON() as { content: unknown };
				calls.drafts.push(body);
				draft = { content: body.content, base_version: 2, updated_at: "2026-12-08T00:00:00Z", problems: [] };
				return json(teammate());
			}
			draft = null;
			return json({});
		}
		if (pathname === "/api/modules/agents/admin/teammates/tm_1/config" && method === "PUT") {
			calls.publishes.push(route.request().postDataJSON());
			draft = null;
			return json(teammate());
		}
		if (pathname === "/api/modules/agents/admin/teammates/tm_1/config/history") return json({ versions: [] });
		if (pathname === "/api/modules/agents/settings") return json({ default_agent: "ti", disabled_agents: [], agents: [{ name: "ti", title: "Ti", enabled: true, customizable: true, teammates: true }] });
		if (pathname === "/api/modules/agents/admin/policy")
			return json({ version: 1, entitled: true, findings: { problems: null, warnings: null }, agents: ["ti"], history: [], policy: { rules: [{ id: "no-crm-writes", principal: "agent", server: "crm", tool: "lead_update", effect: "deny" }] } });
		if (pathname === "/api/modules/agents/admin/connectors")
			return json({
				sealing: true, agents: ["ti"],
				connectors: [{ id: "con_mail", name: "mail", title: "Mail", state: "published", version: 1, draft: {}, discovered: null, generation: 1, credential: false, updated_by: "usr_a", updated_at: "", live: { url: "https://mail.test", auth: { kind: "oauth_user" }, tools: ["send"], agents: ["ti"], tool_defs: [] } }],
			});
		if (pathname.endsWith("/role-assignments")) return json({ assignments: [{ id: "ra_1", user_id: "acc_lead", role_id: "r_1", role_name: "Sales reader", status: "active", revision: 1, created_at: "" }] });
		if (pathname === "/api/modules/automations/admin/automations" && method === "GET")
			return json({ automations: [{ id: "au_1", name: "Lead desk intake", agent: "ti", instruction: "Start with work_brief. - Resumed: carry on.", state: "active", trigger: "event", event_kinds: ["work.offered", "work.asked", "work.answered", "work.resumed"], principal: "acc_lead", runs_per_day: 24, target: "session_per_ref" }] });
		if (pathname === "/api/modules/automations/admin/automations/au_1") return json({ automation: {}, firings: [] });
		if (pathname === "/api/modules/automations/admin/automations/au_1/test") {
			calls.tests.push(route.request().postDataJSON());
			return json({ session_id: "ti.0.test1" });
		}
		if (pathname.includes("/intake")) return json({ user_id: "acc_lead", everyone: true, units: [], work_groups: [] });
		if (pathname.endsWith("/members")) return json({ members: [{ user_id: "usr_a", status: "active" }] });
		if (pathname.endsWith("/permission-catalog")) return json({ modules: [], unavailable: [] });
		if (pathname.endsWith("/roles")) return json({ roles: [] });
		if (pathname === "/api/modules/agents/approvals") return json({ approvals: [] });
		if (pathname === "/api/modules/automations/automations") return json({ automations: [] });
		if (pathname.startsWith("/api/modules/collab/offers")) return json({ offers: [] });
		if (pathname.startsWith("/api/modules/")) return json({ items: [], people: [], units: [], work_groups: [] });
		const rpc = route.request().headers()["agent-method"];
		const result =
			rpc === "skills.tools"
				? { tools: TOOLS }
				: rpc === "session.get"
					? { busy: false, metadata: { simulate: true } }
					: rpc === "session.messages"
						? { messages: [{ id: 1, role: "user", text: "Qualify the new lead" }, { id: 2, role: "tool", callId: "c1", name: "collab_work_act", isError: false }, { id: 3, role: "assistant", text: "Marked it qualified.", stopReason: "stop" }] }
						: rpc === "session.tool"
							? { request: {}, response: { content: [{ type: "text", text: '{"simulated": true, "check": {"valid": true}}' }] } }
							: rpc === "session.list"
								? { sessions: [] }
								: rpc === "agents.list"
									? { agents: [{ name: "ti" }] }
									: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
}

test("a teammate's reach says what it can do, and why not", async ({ page }) => {
	const calls: Calls = { drafts: [], publishes: [], tests: [], patches: [] };
	await mock(page, calls);
	await page.goto("/t/ten_a/teammates/tm_1");
	await page.getByTestId("agent-tab-reach").click();
	const reach = page.getByTestId("agent-reach");
	await expect(reach).toBeVisible();
	for (const group of await reach.locator("details").all()) await group.locator("summary").click();
	await expect(page.getByTestId("reach-collab:work_accept")).toHaveAttribute("data-verdict", "kept");
	await expect(page.getByTestId("reach-collab:work_search")).toHaveAttribute("data-verdict", "offered");
	await expect(page.getByTestId("reach-collab:work_delete")).toHaveAttribute("data-verdict", "off");
	await expect(page.getByTestId("reach-crm:lead_update")).toHaveAttribute("data-verdict", "denied");
	await expect(page.getByTestId("reach-crm:lead_update")).toContainText("no-crm-writes");
	await expect(page.getByTestId("reach-mail:send")).toHaveAttribute("data-verdict", "not_for_teammate");
	await expect(page.getByTestId("agent-reach-roles")).toContainText("Sales reader");
	// The harness's own tools aren't listed: no list reaches them.
	await expect(reach).not.toContainText("load_skill");
});

test("a teammate's changes save as a draft, publish with a reason, and its description saves at once", async ({ page }) => {
	const calls: Calls = { drafts: [], publishes: [], tests: [], patches: [] };
	await mock(page, calls);
	await page.goto("/t/ten_a/teammates/tm_1");
	await page.getByTestId("agent-instructions").fill("Qualify leads. Decline anything else with a reason.");
	await expect(page.getByTestId("agent-draft-saved")).toBeVisible({ timeout: 10_000 });
	expect(calls.drafts.at(-1)).toMatchObject({ content: { instructions: "Qualify leads. Decline anything else with a reason.", tools: { mode: "allow" } }, base_version: 2 });
	expect(calls.publishes).toHaveLength(0);

	await page.getByTestId("agent-publish").click();
	await page.getByTestId("agent-publish-reason").fill("Say what it declines");
	await page.getByTestId("agent-publish-confirm").click();
	await expect.poll(() => calls.publishes.length).toBe(1);
	expect(calls.publishes[0]).toMatchObject({ version: 2, reason: "Say what it declines", content: { instructions: "Qualify leads. Decline anything else with a reason." } });

	await page.getByTestId("teammate-description").fill("Qualifies inbound leads and hands them to reps.");
	await page.getByTestId("teammate-description-save").click();
	await expect.poll(() => calls.patches.at(-1)).toEqual({ description: "Qualifies inbound leads and hands them to reps." });

	// Allow mode: kept tools are locked on, and a tool can be added to the list.
	await page.getByTestId("agent-tab-tools").click();
	await expect(page.getByTestId("agent-tools-allow")).toBeChecked();
	await expect(page.getByTestId("agent-tool-collab:work_accept")).toBeDisabled();
	await expect(page.getByTestId("agent-tool-collab:work_accept")).toBeChecked();
	await page.getByTestId("agent-tool-collab:work_delete").click();
	await expect.poll(() => (calls.drafts.at(-1) as { content: { tools: { on: string[] } } }).content.tools.on).toContain("collab:work_delete");
	// Every tool unless turned off, then a whole group off: control refuses an off that matches a kept tool, so the
	// group's other tools are listed one by one and the kept one stays out of it.
	await page.getByTestId("agent-tools-allow").click();
	await expect(page.getByTestId("agent-tools-allow")).not.toBeChecked();
	const group = page.getByTestId("agent-tools-group-collab");
	if ((await group.textContent())?.match(/on/i)) await group.click();
	await group.click();
	await expect.poll(() => (calls.drafts.at(-1) as { content: { tools: { off?: string[] } } }).content.tools.off ?? []).toContain("collab:work_delete");
	const off = (calls.drafts.at(-1) as { content: { tools: { off?: string[] } } }).content.tools.off ?? [];
	expect(off).not.toContain("collab:*");
	expect(off).not.toContain("collab:work_accept");
	await expect(page.getByTestId("agent-tool-collab:work_accept")).toBeChecked();
});

test("trying a teammate runs as itself and says it's simulated", async ({ page }) => {
	const calls: Calls = { drafts: [], publishes: [], tests: [], patches: [] };
	await mock(page, calls);
	await page.goto("/t/ten_a/teammates/tm_1");
	await page.getByTestId("agent-test-toggle").click();
	await page.getByTestId("skill-test-input").fill("Qualify the new lead");
	await page.getByTestId("skill-test-send").click();
	await expect.poll(() => calls.tests).toEqual([{ text: "Qualify the new lead" }]);
	await expect(page.getByTestId("test-simulated")).toBeVisible();
	await expect(page.getByTestId("skill-test-simulated")).toBeVisible();
	await expect(page.getByTestId("skill-test-log")).toContainText("Marked it qualified.");
	// The panel only reads the run: another message needs a new try.
	await expect(page.getByTestId("skill-test-send")).toBeDisabled();
});

test("a test chat on a harness that doesn't simulate says it has real effects", async ({ page }) => {
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route: Route) => {
		const { pathname } = new URL(route.request().url());
		const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_a", display_name: "Ada", sign_in_name: "ada", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "admin" }] });
		if (pathname === "/api/config") return json({ agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/account", unavailable_modules: [], modules: [{ id: "agents", api_version: 1, features: [] }] });
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname === "/api/modules/agents/settings") return json({ default_agent: "assistant", disabled_agents: [], agents: [{ name: "assistant", title: "Pi Assistant", enabled: true, customizable: true }] });
		if (pathname === "/api/modules/agents/admin/agents/assistant/config")
			return json({ config: { agent: "assistant", version: 0, digest: "", content: {}, updated_by: "", updated_at: "" }, draft: null, models: [], keep_tools: [] });
		if (pathname === "/api/modules/agents/admin/teammates") return json({ teammates: [] });
		if (pathname === "/api/modules/agents/approvals") return json({ approvals: [] });
		if (pathname.startsWith("/api/modules/")) return json({ items: [], automations: [] });
		const rpc = route.request().headers()["agent-method"];
		const result =
			rpc === "session.create"
				? { sessionId: "assistant.0.t1" }
				: rpc === "session.get"
					? { busy: false, metadata: { configDraft: true } }
					: rpc === "session.messages"
						? { messages: [{ id: 1, role: "user", text: "Hi" }, { id: 2, role: "assistant", text: "Hello.", stopReason: "stop" }] }
						: rpc === "agents.list"
							? { agents: [{ name: "assistant" }] }
							: rpc === "session.list"
								? { sessions: [] }
								: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
	await page.goto("/t/ten_a/agents/assistant");
	await page.getByTestId("agent-test-toggle").click();
	await page.getByTestId("skill-test-input").fill("Hi");
	await page.getByTestId("skill-test-send").click();
	await expect(page.getByTestId("test-real")).toBeVisible();
	await expect(page.getByTestId("test-simulated")).toHaveCount(0);
});

test("a teammate's page scrolls, with and without its test chat open", async ({ page }) => {
	const calls: Calls = { drafts: [], publishes: [], tests: [], patches: [] };
	await mock(page, calls);
	await page.setViewportSize({ width: 1280, height: 480 });
	await page.goto("/t/ten_a/teammates/tm_1");
	const scroller = page.getByTestId("teammate-page");
	await expect(scroller).toBeVisible();
	const scrolls = () =>
		scroller.evaluate((el) => {
			el.scrollTop = el.scrollHeight;
			return el.scrollHeight > el.clientHeight && el.scrollTop > 0;
		});
	await expect.poll(scrolls).toBe(true);
	await page.getByTestId("agent-test-toggle").click();
	await expect(page.getByTestId("skill-test-input")).toBeVisible();
	await expect.poll(scrolls).toBe(true);
});

test("a new teammate starts with its agent's shared connectors it's given, and is told which aren't for it", async ({ page }) => {
	const calls: Calls = { drafts: [], publishes: [], tests: [], patches: [] };
	await mock(page, calls);
	const made: { teammate?: { content: { tools: { mode: string; on: string[] } } } } = {};
	const live = (name: string, title: string, kind: string) => ({
		id: `con_${name}`, name, title, state: "published", version: 1, draft: {}, discovered: null, generation: 1, credential: false, updated_by: "usr_a", updated_at: "",
		live: { url: `https://${name}.test`, auth: { kind }, tools: ["any"], agents: ["ti"], tool_defs: [] },
	});
	// Routes added later win: the connectors, the people to pick a manager from, and what creating writes.
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route: Route) => {
		const { pathname } = new URL(route.request().url());
		const method = route.request().method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/modules/agents/admin/connectors")
			return json({ sealing: true, agents: ["ti"], connectors: [live("crm", "CRM", "bearer"), live("wiki", "Wiki", "none"), live("mail", "Mail", "oauth_user"), { ...live("old", "Old", "none"), state: "disabled" }] });
		if (pathname === "/api/modules/agents/admin/agents/ti/config")
			return json({ config: { agent: "ti", version: 0, digest: "", content: {}, updated_by: "", updated_at: "" }, draft: null, models: [], keep_tools: [] });
		if (pathname === "/api/modules/collab/people") return json({ people: [{ user_id: "usr_m", display_name: "Mia", kind: "person" }] });
		if (pathname === "/api/org/ten_a/agent-accounts") return json({ user_id: "acc_new", display_name: "Desk" });
		if (pathname === "/api/modules/agents/admin/teammates" && method === "POST") {
			made.teammate = route.request().postDataJSON();
			return json({ id: "tm_1", account: "acc_new", agent: "ti", title: "Desk", state: "active", version: 1 });
		}
		if (pathname === "/api/modules/automations/admin/automations" && method === "POST") return json({ id: "au_2" });
		return route.fallback();
	});
	await page.goto("/t/ten_a/agents/ti");
	await page.getByRole("button", { name: "New agent teammate" }).click();
	const box = page.getByTestId("teammate-connectors");
	await expect(page.getByTestId("teammate-connector-crm")).toBeChecked();
	await expect(page.getByTestId("teammate-connector-wiki")).toBeChecked();
	await expect(page.getByTestId("teammate-connector-mail")).toHaveCount(0);
	await expect(page.getByTestId("teammate-connector-old")).toHaveCount(0);
	await expect(page.getByTestId("teammate-connectors-personal")).toContainText("Mail");
	await expect(box).not.toContainText("Old");
	await page.getByTestId("teammate-connector-wiki").uncheck();
	await page.getByPlaceholder("Such as Lead desk").fill("Desk");
	await page.getByRole("textbox", { name: "Manager" }).click();
	await page.getByRole("button", { name: /Mia/ }).click();
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect.poll(() => made.teammate?.content.tools).toEqual({ mode: "allow", on: ["crm:*"] });
});

test("a new external teammate starts with every tool on, since its agent keeps none", async ({ page }) => {
	const calls: Calls = { drafts: [], publishes: [], tests: [], patches: [] };
	await mock(page, calls);
	const made: { teammate?: { content: { tools?: unknown } } } = {};
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route: Route) => {
		const { pathname } = new URL(route.request().url());
		const method = route.request().method();
		const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/modules/agents/settings")
			return json({ default_agent: "ti", disabled_agents: [], agents: [{ name: "coder", title: "Coder", enabled: true, customizable: false, teammates: true, external: true, picker: false }] });
		if (pathname === "/api/modules/agents/admin/agents/coder/config")
			return json({ config: { agent: "coder", version: 0, digest: "", content: {}, updated_by: "", updated_at: "" }, draft: null, models: [], keep_tools: [] });
		if (pathname === "/api/modules/collab/people") return json({ people: [{ user_id: "usr_m", display_name: "Mia", kind: "person" }] });
		if (pathname === "/api/org/ten_a/agent-accounts") return json({ user_id: "acc_new", display_name: "Builder" });
		if (pathname === "/api/modules/agents/admin/teammates" && method === "POST") {
			made.teammate = route.request().postDataJSON();
			return json({ id: "tm_1", account: "acc_new", agent: "coder", title: "Builder", state: "active", version: 1 });
		}
		if (pathname === "/api/modules/automations/admin/automations" && method === "POST") return json({ id: "au_2" });
		return route.fallback();
	});
	await page.goto("/t/ten_a/agents/coder");
	await page.getByRole("button", { name: "New agent teammate" }).click();
	await expect(page.getByTestId("teammate-connectors")).toHaveCount(0);
	await page.getByPlaceholder("Such as Lead desk").fill("Builder");
	await page.getByRole("textbox", { name: "Manager" }).click();
	await page.getByRole("button", { name: /Mia/ }).click();
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect.poll(() => made.teammate?.content.tools).toEqual({});
});
