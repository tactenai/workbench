import { expect, test, type Page } from "@playwright/test";

// Memory's screens (the workspace's openspec workbench/memory spec), against a fake t10-memory and collab: everything
// under /api is mocked, so this needs only the page.
const at = new Date(Date.now() - 3_600_000).toISOString();
type Rec = Record<string, unknown> & { id: string; scope: string; scope_ref: string; state: string; text: string; author: string; pinned: boolean; kind: string };
const rec = (over: Partial<Rec> & { id: string; text: string }): Rec => ({
	scope: "team", scope_ref: "collab:work_group:wg_1", team_name: "Platform", kind: "convention", pinned: false, state: "active", source: "settings",
	author: "usr_dan", author_kind: "person", revision: 1, created_at: at, updated_at: at, ...over,
});

type World = {
	me: string;
	role?: "admin" | "member";
	curator?: boolean;
	down?: boolean;
	language?: "en" | "zh-Hans";
	records: Rec[];
	groups?: Record<string, { name: string; members: { user_id: string; role: string; source: string }[] }>;
	proposals?: Record<string, unknown>[];
	/** What was sent: memory writes, and the agent's session calls. */
	sent: { method: string; path: string; body?: unknown }[];
	mySettings?: { use_memory: boolean; save_memory: boolean };
	sessionMetadata?: Record<string, unknown>;
};

const people = [
	{ user_id: "usr_dan", display_name: "Dan" },
	{ user_id: "usr_mia", display_name: "Mia" },
	{ user_id: "usr_eve", display_name: "Eve" },
	{ user_id: "usr_carol", display_name: "Carol" },
	{ user_id: "acc_builder", display_name: "Builder" },
];

const ontology = {
	module: "memory", version: 1, object_types: { memory: { label: "Memory", label_zh: "记忆", title: "text", implements: [], properties: {}, links: {} } },
	action_types: {
		"memory.remember": { label: "Remember", label_zh: "记住", permission: "memory:use", idempotent: false, undo: false, agent: "propose", params: { scope: { type: "enum", name: "Scope", name_zh: "范围", values: ["person", "team", "org"] }, text: { type: "text", name: "Text", name_zh: "内容" } } },
	},
	restricted: [], interfaces: [], events: {}, tenant: { revision: 1 },
};

async function open(page: Page, path: string, world: World) {
	await page.addInitScript((frame) => {
		const original = window.fetch;
		window.fetch = (input, init) => {
			const accept = new Headers(init?.headers).get("accept") ?? "";
			if (String(input).endsWith("/agent") && accept.includes("text/event-stream")) {
				const body = new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(frame)) });
				return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
			}
			return original(input, init);
		};
	}, `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n`);
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const { pathname } = url;
		const method = request.method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		const body = request.postData() ? (request.postDataJSON() as Record<string, unknown>) : undefined;
		const admin = world.role === "admin";
		const owns = (ref: string) => Object.entries(world.groups ?? {}).some(([id, group]) => ref === `collab:work_group:${id}` && group.members.some((m) => m.user_id === world.me && m.role === "owner"));
		const reviews = (r: Rec) => (r.scope === "team" ? owns(r.scope_ref) || admin : r.scope === "org" ? world.curator === true : r.scope_ref === world.me || admin || world.me === "usr_carol");
		if (pathname === "/api/me") return json({ user_id: world.me, display_name: people.find((p) => p.user_id === world.me)?.display_name ?? "Me", sign_in_name: world.me, active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: world.role ?? "member" }] });
		if (pathname === "/api/config") {
			return json({
				agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account",
				unavailable_modules: world.down ? ["memory"] : [],
				modules: [{ id: "collab", api_version: 1, features: ["attention"] }, ...(world.down ? [] : [{ id: "memory", api_version: 1, features: ["ontology", "auto_apply"], action_prefix: "memory" }])],
			});
		}
		if (pathname === "/api/preferences") return json({ language: world.language ?? "en", languages: ["en", "zh-Hans"] });
		if (pathname === "/api/auto-apply") return json({ modules: [] });
		if (pathname.startsWith("/api/modules/memory/")) {
			if (world.down) return json({ error: "unavailable" }, 503);
			const path = pathname.slice("/api/modules/memory".length);
			if (method !== "GET") world.sent.push({ method, path, body });
			if (path === "/v1/settings") return json({ person_on: true, team_on: true, org_on: true, curator: world.curator === true, admin });
			if (path === "/v1/me/memory-settings") {
				world.mySettings = { ...(world.mySettings ?? { use_memory: true, save_memory: true }), ...(method === "PUT" ? body : {}) };
				return json(world.mySettings);
			}
			if (path === "/v1/me/teams") return json({ teams: Object.entries(world.groups ?? {}).map(([id, g]) => ({ ref: `collab:work_group:${id}`, name: g.name, role: "member" })) });
			if (path === "/v1/me/memory/delete-all") {
				world.records = world.records.filter((r) => !(r.scope === "person" && r.scope_ref === world.me));
				return json({ forgotten: 1 });
			}
			if (path === "/v1/admin/settings") {
				if (!admin) return json({ error: "forbidden", message: "" }, 403);
				return json({ person_on: true, team_on: true, org_on: true, limits: { person_active: 200, person_pinned: 20, team_active: 500, team_pinned: 20, org_active: 1000, org_pinned: 30 }, budget_bytes: 6144, auto_apply_personal: false, personal_retention_days: 0 });
			}
			if (path === "/v1/admin/memory-counts") {
				if (!admin) return json({ error: "forbidden", message: "" }, 403);
				const counts: Record<string, Record<string, number>> = { person: {}, team: {}, org: {} };
				for (const r of world.records) counts[r.scope]![r.state] = (counts[r.scope]![r.state] ?? 0) + 1;
				return json({ counts });
			}
			if (path === "/v1/suggestions") {
				const suggestions = world.records.filter((r) => r.state === "suggested" && reviews(r)).map((r) => (r.scope === "person" && r.scope_ref !== world.me ? { ...r, for: r.scope_ref } : r));
				return json({ suggestions, count: suggestions.length });
			}
			if (path === "/v1/memory" && method === "GET") {
				const scope = url.searchParams.get("scope");
				const states = (url.searchParams.get("state") ?? "active").split(",");
				const owner = url.searchParams.get("owner") ?? world.me;
				if (scope === "person" && owner !== world.me && !(admin || world.me === "usr_carol")) return json({ error: "forbidden", message: "" }, 403);
				const found = world.records.filter((r) => r.scope === scope && states.includes(r.state) && (scope !== "team" || r.scope_ref === url.searchParams.get("team")) && (scope !== "person" || r.scope_ref === owner));
				return json({ records: found.sort((a, b) => Number(b.pinned) - Number(a.pinned)) });
			}
			if (path === "/v1/memory" && method === "POST") {
				const made = rec({ id: `mem_${world.records.length + 1}`, scope: body?.scope as string, scope_ref: body?.scope === "person" ? world.me : body?.scope === "team" ? (body.team as string) : "", kind: body?.kind as string, text: body?.text as string, pinned: body?.pinned === true, author: world.me });
				world.records.push(made);
				return json(made, 201);
			}
			const one = path.match(/^\/v1\/memory\/([^/]+)(?:\/(\w+))?$/);
			const found = one ? world.records.find((r) => r.id === one[1]) : undefined;
			if (one && found) {
				if (method === "GET") return json(found);
				if (method === "PATCH") Object.assign(found, body, { revision: (found.revision as number) + 1 });
				const verb = one[2];
				if (verb === "accept") Object.assign(found, { state: "active", reviewed_by: world.me });
				if (verb === "reject") found.state = "rejected";
				if (verb === "forget") found.state = "forgotten";
				if (verb === "retire") found.state = "retired";
				if (verb === "restore") found.state = "active";
				return json(found);
			}
			if (path === "/v1/module") return json({ id: "memory", api_version: 1, features: ["ontology", "auto_apply"], action_prefix: "memory" });
			if (path === "/v1/ontology") return json(ontology);
			if (path === "/v1/proposals") return json({ proposals: world.proposals ?? [] });
			if (path === "/v1/done") return json({ done: [] });
			if (path === "/v1/objects/resolve") return json({ objects: [] });
			return json({ error: "not_found", message: "" }, 404);
		}
		if (pathname === "/api/modules/collab/people") return json({ people });
		const group = pathname.match(/^\/api\/modules\/collab\/work-groups\/([^/]+)$/);
		if (group) {
			const found = world.groups?.[group[1]!];
			return found ? json({ id: group[1], name: found.name, members: found.members, archived_at: null }) : json({ error: "not_found" }, 404);
		}
		if (pathname === "/api/modules/collab/work-items/wi_1") {
			return json({ id: "wi_1", title: "Quote for Contoso", description: "", status: "todo", priority: "normal", due_at: null, creator_id: world.me, version: 4, owners: [world.me], collaborators: [], created_at: at, updated_at: at, links: [], type: "collab.task", type_version: 1, fields: {}, visibility: "team", can: { edit: true, send: true } });
		}
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname.startsWith("/api/modules/") || pathname.startsWith("/api/org/")) return json({ items: [], people: [], units: [], comments: [], events: [], offers: [], approvals: [], automations: [], work_groups: [], teammates: [] });
		if (method === "GET") return route.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n` });
		const agentMethod = request.headers()["agent-method"] ?? "";
		const params = (body as { params?: Record<string, unknown> } | undefined)?.params ?? {};
		if (agentMethod.startsWith("session.") && agentMethod !== "session.list" && agentMethod !== "session.get" && agentMethod !== "session.messages") world.sent.push({ method: agentMethod, path: "/agent", body: params });
		if (agentMethod === "session.update" && params.metadata) world.sessionMetadata = params.metadata as Record<string, unknown>;
		const session = { sessionId: "assistant.r0.1", profile: "chat", createdAt: Date.now(), lastActiveAt: Date.now(), busy: false, capabilities: ["steer"], metadata: world.sessionMetadata ?? { title: "Plan" } };
		const result =
			agentMethod === "agents.list" ? { agents: [{ name: "assistant" }] }
			: agentMethod === "session.list" ? { sessions: [session] }
			: agentMethod === "session.get" ? session
			: agentMethod === "session.messages" ? { messages: [] }
			: agentMethod === "session.create" ? { sessionId: "assistant.r0.1" }
			: agentMethod === "session.update" ? session
			: agentMethod === "session.prompt" ? { turnId: "t1", submissionId: 1, status: "accepted" }
			: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
	await page.goto(path);
}

const wg1 = { name: "Platform", members: [{ user_id: "usr_dan", role: "owner", source: "manual" }, { user_id: "usr_mia", role: "member", source: "manual" }, { user_id: "acc_builder", role: "member", source: "manual" }] };

test.describe("Settings → Memory", () => {
	test("add and pin a preference, switch saving off, and delete all with a confirmation that keeps conversations", async ({ page }) => {
		const world: World = { me: "usr_mia", records: [rec({ id: "mem_old", scope: "person", scope_ref: "usr_mia", kind: "fact", text: "Works in Shanghai" })], sent: [] };
		await open(page, "/t/ten_a/settings", world);
		const card = page.getByTestId("settings-memory");
		await expect(card.getByRole("heading", { name: "Memory" })).toBeVisible();
		await card.getByRole("textbox", { name: "What to remember" }).fill("Answer in Chinese unless I write English");
		await card.getByRole("combobox", { name: "Kind" }).first().selectOption("preference");
		await card.getByRole("checkbox", { name: "Pinned" }).check();
		await card.getByRole("button", { name: "Add" }).click();
		const added = card.getByRole("listitem", { name: "Answer in Chinese unless I write English" });
		await expect(added.getByLabel("Pinned")).toBeVisible();
		await expect(card.getByRole("list", { name: "My memory" }).getByRole("listitem").first()).toHaveAccessibleName("Answer in Chinese unless I write English");
		expect(world.sent.find((s) => s.path === "/v1/memory")?.body).toMatchObject({ scope: "person", kind: "preference", pinned: true });

		await card.getByTestId("memory-save").uncheck();
		await expect.poll(() => world.mySettings?.save_memory).toBe(false);

		await card.getByRole("button", { name: "Delete all" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog.getByText("Your conversations are kept.", { exact: false })).toBeVisible();
		await dialog.getByRole("button", { name: "Delete all" }).click();
		await expect(card.getByRole("list", { name: "My memory" }).getByRole("listitem")).toHaveCount(0);
		expect(world.sent.some((s) => s.path === "/v1/me/memory/delete-all")).toBe(true);
	});

	test("module down: no Memory entry, and the rest of Settings works", async ({ page }) => {
		await open(page, "/t/ten_a/settings", { me: "usr_mia", down: true, records: [], sent: [] });
		await expect(page.getByRole("heading", { name: "Workbench settings" })).toBeVisible();
		await expect(page.getByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
		await expect(page.getByTestId("settings-memory")).toHaveCount(0);
	});
});

test.describe("A work group's Memory tab", () => {
	test("an owner accepts Builder's suggestion: it joins the team's memory with Builder as author and the owner as who accepted", async ({ page }) => {
		const world: World = { me: "usr_dan", groups: { wg_1: wg1 }, sent: [], records: [rec({ id: "mem_s", state: "suggested", text: "Reviews need two approvals", author: "acc_builder", author_kind: "agent", source: "conversation" })] };
		await open(page, "/t/ten_a/work-groups/wg_1?view=memory", world);
		const tab = page.getByTestId("team-memory");
		const review = tab.locator("section", { has: page.getByRole("heading", { name: /Suggestions to review/ }) });
		await expect(review.getByText("Suggested by Builder")).toBeVisible();
		await review.getByRole("button", { name: "Accept" }).click();
		await expect(review).toHaveCount(0);
		const row = tab.getByRole("list", { name: "Memory" }).getByRole("listitem", { name: "Reviews need two approvals" });
		await expect(row.getByText(/Added by Builder/)).toBeVisible();
		await expect(row.getByText(/Accepted by Dan/)).toBeVisible();
		await expect(row.getByRole("button", { name: "Retire" })).toBeVisible();
	});

	test("a plain member sees no suggestions, and no edit or retire on what others added", async ({ page }) => {
		const world: World = {
			me: "usr_mia", groups: { wg_1: wg1 }, sent: [],
			records: [rec({ id: "mem_s", state: "suggested", text: "Reviews need two approvals", author: "acc_builder" }), rec({ id: "mem_o", text: "CI runs with make ci", author: "usr_dan" }), rec({ id: "mem_m", text: "Standup at ten", author: "usr_mia" })],
		};
		await open(page, "/t/ten_a/work-groups/wg_1", world);
		await page.getByRole("tab", { name: "Memory" }).click();
		const tab = page.getByTestId("team-memory");
		await expect(tab.getByRole("listitem", { name: "CI runs with make ci" })).toBeVisible();
		await expect(tab.getByRole("heading", { name: /Suggestions to review/ })).toHaveCount(0);
		await expect(tab.getByRole("listitem", { name: "CI runs with make ci" }).getByRole("button")).toHaveCount(0);
		await expect(tab.getByRole("listitem", { name: "Standup at ten" }).getByRole("button", { name: "Edit" })).toBeVisible();
		await tab.getByRole("textbox", { name: "What to remember" }).fill("Deploys on Thursdays");
		await tab.getByRole("button", { name: "Add" }).click();
		await expect(tab.getByRole("listitem", { name: "Deploys on Thursdays" })).toBeVisible();
		expect(world.sent.find((s) => s.path === "/v1/memory")?.body).toMatchObject({ scope: "team", team: "collab:work_group:wg_1" });
	});
});

test.describe("Administration → Org memory", () => {
	test("a curator who isn't an admin sees org records and suggestions, and no Memory settings", async ({ page }) => {
		const world: World = { me: "usr_eve", curator: true, sent: [], records: [rec({ id: "o1", scope: "org", scope_ref: "", text: "Fiscal year starts in April" }), rec({ id: "o2", scope: "org", scope_ref: "", state: "suggested", text: "Office closes at 6", author: "usr_mia" })] };
		await open(page, "/t/ten_a/", world);
		await page.getByRole("link", { name: "Administration" }).click();
		await expect(page.getByRole("tab", { name: "Org memory" })).toBeVisible();
		await expect(page.getByRole("tab", { name: "People" })).toHaveCount(0);
		const org = page.getByTestId("org-memory");
		await expect(org.getByRole("listitem", { name: "Fiscal year starts in April" })).toBeVisible();
		await expect(org.getByRole("listitem", { name: "Office closes at 6" }).getByRole("button", { name: "Accept" })).toBeVisible();
		await expect(page.getByTestId("memory-settings")).toHaveCount(0);
	});

	test("a tenant admin's Memory settings count each scope's records, with no personal text", async ({ page }) => {
		const world: World = {
			me: "usr_dan", role: "admin", sent: [],
			records: [rec({ id: "p1", scope: "person", scope_ref: "usr_mia", text: "Mia's private preference" }), rec({ id: "p2", scope: "person", scope_ref: "usr_eve", text: "Eve's" }), rec({ id: "t1", text: "Team rule" }), rec({ id: "o1", scope: "org", scope_ref: "", text: "Org rule" })],
		};
		await open(page, "/t/ten_a/admin?tab=memory", world);
		const settings = page.getByTestId("memory-settings");
		await expect(settings.getByRole("heading", { name: "Memory settings" })).toBeVisible();
		const counts = settings.getByTestId("memory-counts");
		await expect(counts.getByRole("row", { name: /Personal memory/ })).toContainText("2");
		await expect(counts.getByRole("row", { name: /Team memory/ })).toContainText("1");
		await expect(page.getByText("Mia's private preference")).toHaveCount(0);
		await settings.getByTestId("memory-auto_apply_personal").check();
		await settings.getByRole("button", { name: "Save" }).click();
		await expect.poll(() => world.sent.find((s) => s.path === "/v1/admin/settings")?.body).toMatchObject({ auto_apply_personal: true, budget_bytes: 6144 });
	});
});

test("an agent's manager accepts its suggestion and forgets a record on its memory page", async ({ page }) => {
	const world: World = {
		me: "usr_carol", sent: [],
		records: [rec({ id: "a1", scope: "person", scope_ref: "acc_builder", state: "suggested", text: "Repo uses pnpm", author: "acc_builder", author_kind: "agent" }), rec({ id: "a2", scope: "person", scope_ref: "acc_builder", text: "Old fact", author: "acc_builder", author_kind: "agent" })],
	};
	await open(page, "/t/ten_a/", world);
	const row = page.getByTestId("memory-suggestions-row");
	await expect(row).toContainText("1");
	await row.getByRole("link").click();
	await page.getByRole("link", { name: "Builder" }).click();
	const memory = page.getByTestId("agent-memory");
	await memory.getByRole("listitem", { name: "Repo uses pnpm" }).getByRole("button", { name: "Accept" }).click();
	await expect(memory.getByRole("list", { name: "Memory" }).getByRole("listitem", { name: "Repo uses pnpm" })).toBeVisible();
	await memory.getByRole("listitem", { name: "Old fact" }).getByRole("button", { name: "Forget" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Forget" }).click();
	await expect(memory.getByRole("listitem", { name: "Old fact" })).toHaveCount(0);
});

test("Home's row counts suggestions across two teams and leads to each", async ({ page }) => {
	const world: World = {
		me: "usr_dan", sent: [],
		groups: { wg_1: wg1, wg_2: { name: "Design", members: [{ user_id: "usr_dan", role: "owner", source: "manual" }] } },
		records: [rec({ id: "s1", state: "suggested", text: "Reviews need two approvals", author: "acc_builder" }), rec({ id: "s2", state: "suggested", scope_ref: "collab:work_group:wg_2", team_name: "Design", text: "Use the 8px grid", author: "usr_mia" })],
	};
	await open(page, "/t/ten_a/", world);
	const row = page.getByTestId("memory-suggestions-row");
	await expect(row.getByRole("link", { name: "Memory suggestions to review" })).toBeVisible();
	await expect(row.locator(".badge")).toHaveText("2");
	await row.getByRole("link").click();
	await expect(page.getByRole("region", { name: "Platform" }).getByRole("listitem", { name: "Reviews need two approvals" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Design" }).getByRole("listitem", { name: "Use the 8px grid" })).toBeVisible();
	await page.getByRole("link", { name: "Design" }).click();
	await expect(page).toHaveURL(/work-groups\/wg_2\?view=memory/);
});

test("no row on Home without suggestions", async ({ page }) => {
	await open(page, "/t/ten_a/", { me: "usr_mia", sent: [], records: [] });
	await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible();
	await expect(page.getByTestId("memory-suggestions-row")).toHaveCount(0);
});

test("an org draft from a member says 组织记忆 and that a curator will review it", async ({ page }) => {
	const world: World = {
		me: "usr_mia", language: "zh-Hans", sent: [], records: [],
		proposals: [{ id: "prp_1", action: "memory.remember", params: { scope: "org", text: "Fiscal year starts in April" }, agent: "agent-ti", created_at: at, expires_at: new Date(Date.now() + 86_400_000).toISOString() }],
	};
	await open(page, "/t/ten_a/", world);
	const note = page.getByTestId("memory-draft-note");
	await expect(note).toContainText("保存到组织记忆");
	await expect(note).toContainText("记忆管理员审核");
	await expect(page.getByRole("article").getByText("Fiscal year starts in April")).toBeVisible();
});

test.describe("A conversation and memory", () => {
	test("turning memory off sets metadata.memory and shows it's off", async ({ page }) => {
		const world: World = { me: "usr_mia", sent: [], records: [], sessionMetadata: { title: "Plan" } };
		await open(page, "/t/ten_a/c/assistant.r0.1", world);
		await page.getByTestId("memory-toggle").click();
		await expect(page.getByTestId("memory-off")).toHaveText("Memory is off");
		expect(world.sessionMetadata).toEqual({ title: "Plan", memory: "off" });
		await page.locator(".composer textarea").fill("Draft the report");
		await page.locator(".composer textarea").press("Enter");
		await expect.poll(() => world.sent.some((s) => s.method === "session.prompt")).toBe(true);
		expect(world.sessionMetadata?.memory).toBe("off");
		await page.getByTestId("memory-toggle").click();
		await expect(page.getByTestId("memory-off")).toHaveCount(0);
		expect(world.sessionMetadata?.memory).toBe("on");
	});

	test("Ask from a task sets metadata.about to the task", async ({ page }) => {
		const world: World = { me: "usr_mia", sent: [], records: [] };
		await open(page, "/t/ten_a/tasks/wi_1", world);
		await page.getByRole("button", { name: "Work on this with my agent" }).first().click();
		await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
		await expect(page).toHaveURL(/\/c\/assistant\.r0\.1/);
		expect(world.sent.find((s) => s.method === "session.create")?.body).toMatchObject({ metadata: { about: ["collab:work_item:wi_1"] } });
	});

	test("Ask from a work group sets metadata.about to the work group", async ({ page }) => {
		const world: World = { me: "usr_mia", sent: [], records: [], groups: { wg_1: wg1 } };
		await open(page, "/t/ten_a/work-groups/wg_1", world);
		await page.getByRole("button", { name: "Ask about this work group" }).click();
		await expect(page).toHaveURL(/\/c\/assistant\.r0\.1/);
		expect(world.sent.find((s) => s.method === "session.create")?.body).toMatchObject({ metadata: { about: ["collab:work_group:wg_1"], title: "Platform" } });
	});
});
