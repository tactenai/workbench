import { expect, test, type Page } from "@playwright/test";

// "For you to confirm" and "Done for you": every module's drafts and what agents did, on Home, and those about a task
// on its page. Everything under /api is
// mocked, so this needs only the page: collab and another module serve the ontology, and one module is down.
const now = Date.now();
const iso = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const descriptor = (module: string, actions: Record<string, unknown>) => ({
	module, version: 1, object_types: { work_item: { label: "Task", label_zh: "任务", title: "title", implements: [], properties: {}, links: {} } },
	action_types: actions, restricted: [], interfaces: [], events: {}, tenant: { revision: 1 },
});
const send = {
	label: "Send", label_zh: "转交", on: "work_item", permission: "work:send", idempotent: false, undo: false, agent: "propose",
	params: { to: { type: "ref", to: "auth:user", name: "To", name_zh: "转给" }, note: { type: "text", name: "Note", name_zh: "附言" } },
};
const followup = { label: "New follow-up", label_zh: "新建跟进", permission: "x", idempotent: false, undo: false, agent: "propose", params: { title: { type: "string", name: "Title" } } };

type State = {
	proposals: Record<string, unknown>[];
	confirmed: string[];
	stale: boolean;
	language?: "en" | "zh-Hans";
	undos?: Record<string, unknown>[];
	undone?: string[];
	/** With it, collab lists auto_apply and serves GET /v1/done; an undo marks the entry undone_at, and its task is gone. */
	done?: Record<string, unknown>[];
	conflict?: boolean;
	/** Drafts a group confirm finds stale. */
	staleInGroup?: string[];
};

async function open(page: Page, path: string, state: State) {
	// A click asks whether the sign-in still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const request = route.request();
		const { pathname } = new URL(request.url());
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_a", display_name: "Wei", sign_in_name: "wei", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "member" }] });
		if (pathname === "/api/config") {
			return json({
				agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [],
				modules: [
					{ id: "collab", api_version: 1, features: ["attention", "ontology"] },
					{ id: "property", api_version: 1, features: ["ontology"] },
					{ id: "facilities", api_version: 1, features: ["ontology"] },
				],
			});
		}
		if (pathname === "/api/preferences") return json({ language: state.language ?? "en", languages: ["en", "zh-Hans"] });
		if (pathname === "/api/modules/collab/v1/module") return json({ id: "collab", api_version: 1, features: state.done ? ["ontology", "auto_apply"] : ["ontology"] });
		if (pathname === "/api/modules/collab/v1/done") return json({ done: state.done ?? [] });
		if (pathname === "/api/modules/collab/v1/ontology") return json(descriptor("collab", { "work_item.send": send, "work_item.create": create }));
		if (pathname === "/api/modules/collab/v1/proposals") return json({ proposals: state.proposals });
		if (pathname === "/api/modules/collab/v1/undo") return json({ undo: state.undos ?? [] });
		if (pathname === "/api/modules/collab/v1/undo/undo_1") {
			if (state.conflict) return json({ error: "undo_conflict", message: "" }, 409);
			state.undone?.push("undo_1");
			state.undos = (state.undos ?? []).filter((u) => u.id !== "undo_1");
			state.done = state.done?.map(({ undo_id, undo_expires_at, ...rest }) => (undo_id === "undo_1" ? { ...rest, undone_at: iso(0) } : { undo_id, undo_expires_at, ...rest }));
			return json({ object: null });
		}
		if (pathname === "/api/modules/collab/v1/objects/resolve") {
			return json({
				objects: [
					{ ref: "collab:work_item:wi_1", type: "work_item", title: "Quote for Contoso", actions: [] },
					// Undone, the task is gone, as collab deletes a task its undo takes back.
					...((state.undone ?? []).includes("undo_1") ? [] : [{ ref: "collab:work_item:wi_7", type: "work_item", title: "Book the venue", actions: [] }]),
				],
			});
		}
		if (pathname === "/api/modules/collab/v1/objects/work_item/wi_1") return json({ ref: "collab:work_item:wi_1", type: "work_item", title: "Quote for Contoso", revision: 4, properties: {}, actions: [] });
		if (pathname === "/api/modules/collab/v1/proposals/prp_send/confirm") {
			const body = request.postDataJSON() as { revision?: number };
			if (state.stale && body.revision !== 4) return json({ error: "stale_revision", message: "" }, 409);
			state.confirmed.push(`prp_send@${body.revision ?? "drafted"}`);
			state.proposals = state.proposals.filter((p) => p.id !== "prp_send");
			return json({ object: null });
		}
		const group = pathname.match(/^\/api\/modules\/collab\/v1\/proposals\/groups\/([^/]+)\/(confirm|dismiss)$/);
		if (group) {
			const members = state.proposals.filter((p) => (p.group as { id: string } | undefined)?.id === group[1]);
			if (group[2] === "dismiss") {
				state.proposals = state.proposals.filter((p) => !members.includes(p));
				return json({ dismissed: members.map((p) => p.id) });
			}
			const results = members.map((p) => {
				if (state.staleInGroup?.includes(p.id as string)) return { proposal: p.id, error: { code: "stale_revision", revision: 4 } };
				state.confirmed.push(p.id as string);
				state.proposals = state.proposals.filter((q) => q.id !== p.id);
				return { proposal: p.id, object: null };
			});
			return json({ results });
		}
		const single = pathname.match(/^\/api\/modules\/collab\/v1\/proposals\/(prp_g\d)\/confirm$/);
		if (single) {
			const body = request.postDataJSON() as { revision?: number };
			state.confirmed.push(`${single[1]}@${body.revision ?? "drafted"}`);
			state.proposals = state.proposals.filter((p) => p.id !== single[1]);
			return json({ object: null });
		}
		if (pathname === "/api/modules/collab/v1/proposals/prp_send/dismiss") {
			state.proposals = state.proposals.filter((p) => p.id !== "prp_send");
			return route.fulfill({ status: 204 });
		}
		if (pathname === "/api/modules/property/v1/module") return json({ id: "property", api_version: 1, features: ["ontology"] });
		if (pathname === "/api/modules/property/v1/ontology") return json(descriptor("property", { "followup.create": followup }));
		if (pathname === "/api/modules/property/v1/undo") return json({ undo: [] });
		if (pathname === "/api/modules/property/v1/proposals") return json({ proposals: [{ id: "prp_f", action: "followup.create", params: { title: "Call back" }, agent: "agent-ti", created_at: iso(30), expires_at: iso(-10_000) }] });
		if (pathname.startsWith("/api/modules/facilities/")) return json({ error: "unavailable" }, 503);
		if (pathname === "/api/modules/collab/people") return json({ people: [{ user_id: "usr_bob", display_name: "Bob Li" }] });
		if (pathname === "/api/modules/collab/work-items/wi_1") {
			return json({ id: "wi_1", title: "Quote for Contoso", description: "", status: "todo", priority: "normal", due_at: null, creator_id: "usr_a", version: 4, owners: ["usr_a"], collaborators: [], created_at: iso(60), updated_at: iso(1), links: [], type: "collab.task", type_version: 1, fields: {}, visibility: "team", can: { edit: true, send: true } });
		}
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname.startsWith("/api/modules/")) return json({ items: [], people: [], units: [], comments: [], events: [], offers: [], approvals: [], automations: [] });
		const method = request.headers()["agent-method"];
		return json({ jsonrpc: "2.0", id: 1, result: method === "agents.list" ? { agents: [{ name: "assistant" }] } : method === "session.list" ? { sessions: [] } : {} });
	});
	await page.goto(path);
}

const madeTask = { id: "undo_1", action: "work_item.create", object: "collab:work_item:wi_7", agent: "svc_agent-ti", created_at: iso(3), expires_at: iso(-24 * 60) };
const create = { label: "New task", label_zh: "新建任务", permission: "work:write", idempotent: true, undo: true, undo_window: 86400, agent: "undoable", params: { title: { type: "string", name: "Title" } } };

const sendDraft = { id: "prp_send", action: "work_item.send", object: "collab:work_item:wi_1", revision: 2, params: { to: "auth:user:usr_bob", note: "You know Contoso" }, agent: "agent-ti", created_at: iso(5), expires_at: iso(-10_000) };

test("Home shows every module's drafts, names whom a send is for, and confirms one", async ({ page }) => {
	const state: State = { proposals: [sendDraft], confirmed: [], stale: false };
	await open(page, "/t/ten_a/", state);
	const drafts = page.locator("section", { has: page.getByRole("heading", { name: "For you to confirm" }) });
	const card = drafts.getByRole("article", { name: "Send" });
	await expect(card.getByRole("link", { name: "Task · Quote for Contoso" })).toHaveAttribute("href", "/t/ten_a/tasks/wi_1");
	await expect(card.getByText("Bob Li")).toBeVisible();
	await expect(card.getByText("You know Contoso")).toBeVisible();
	await expect(drafts.getByRole("article", { name: "New follow-up" })).toBeVisible();
	await expect(drafts.getByText("Some drafts couldn't be loaded: facilities.")).toBeVisible();
	await card.getByRole("button", { name: "Confirm" }).click();
	await expect(drafts.getByRole("article", { name: "Send" })).toHaveCount(0);
	expect(state.confirmed).toEqual(["prp_send@drafted"]);
});

test("a draft whose task changed says so, and is confirmed anyway with the task as it is now", async ({ page }) => {
	const state: State = { proposals: [sendDraft], confirmed: [], stale: true };
	await open(page, "/t/ten_a/", state);
	const card = page.getByRole("article", { name: "Send" });
	await card.getByRole("button", { name: "Confirm" }).click();
	await expect(card.getByRole("alert")).toHaveText("This changed since it was drafted. Check it, then confirm anyway or dismiss it.");
	await card.getByRole("button", { name: "Confirm anyway" }).click();
	await expect(page.getByRole("article", { name: "Send" })).toHaveCount(0);
	expect(state.confirmed).toEqual(["prp_send@4"]);
});

test("a task's page shows the drafts about it, and dismissing one changes nothing else", async ({ page }) => {
	const state: State = { proposals: [sendDraft], confirmed: [], stale: false };
	await open(page, "/t/ten_a/tasks/wi_1", state);
	const card = page.getByRole("article", { name: "Send" });
	await expect(card).toBeVisible();
	await expect(page.getByRole("article", { name: "New follow-up" })).toHaveCount(0);
	await card.getByRole("button", { name: "Dismiss" }).click();
	await expect(page.getByRole("article", { name: "Send" })).toHaveCount(0);
	expect(state.confirmed).toEqual([]);
});

test("the drafts read in Chinese", async ({ page }) => {
	await open(page, "/t/ten_a/", { proposals: [sendDraft], confirmed: [], stale: false, language: "zh-Hans" });
	const drafts = page.locator("section", { has: page.getByRole("heading", { name: "待您确认" }) });
	await expect(drafts.getByRole("article", { name: "转交" })).toBeVisible();
	await expect(drafts.getByText("转给")).toBeVisible();
});

test("what the assistant did shows under Done for you, and Undo takes it back", async ({ page }) => {
	const state: State = { proposals: [], confirmed: [], stale: false, undos: [madeTask], undone: [] };
	await open(page, "/t/ten_a/", state);
	const done = page.locator("section", { has: page.getByRole("heading", { name: "Done for you" }) });
	const card = done.getByRole("article", { name: "New task" });
	await expect(card.getByRole("link", { name: "Task · Book the venue" })).toHaveAttribute("href", "/t/ten_a/tasks/wi_7");
	await expect(card.getByText(/You can undo this until/)).toBeVisible();
	await card.getByRole("button", { name: "Undo" }).click();
	await expect(page.getByRole("heading", { name: "Done for you" })).toHaveCount(0);
	expect(state.undone).toEqual(["undo_1"]);
});

test("from a module that lists auto_apply, an undone entry leaves Done for you, now and after a reload", async ({ page }) => {
	const madeDone = { id: "done_1", action: "work_item.create", object: "collab:work_item:wi_7", agent: "svc_agent-ti", created_at: iso(3), undo_id: "undo_1", undo_expires_at: iso(-24 * 60) };
	const state: State = { proposals: [], confirmed: [], stale: false, undone: [], done: [madeDone] };
	await open(page, "/t/ten_a/", state);
	const card = page.getByRole("article", { name: "New task" });
	await expect(card.getByText(/You can undo this until/)).toBeVisible();
	await card.getByRole("button", { name: "Undo" }).click();
	await expect(page.getByText("Undone", { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Done for you" })).toHaveCount(0);
	expect(state.undone).toEqual(["undo_1"]);
	expect(state.done?.[0]?.undone_at).toBeDefined();
	// The module still lists it, with undone_at: after a reload it stays gone, with no "can't be undone" or raw reference.
	await page.reload();
	await expect(page.getByRole("heading", { name: "Good morning, Wei" }).or(page.getByRole("heading", { name: /Wei/ })).first()).toBeVisible();
	await expect(page.getByRole("heading", { name: "Done for you" })).toHaveCount(0);
	await expect(page.getByText("This can't be undone.")).toHaveCount(0);
	await expect(page.getByText("collab:work_item:wi_7")).toHaveCount(0);
});

test("an undo the module refuses says why, and keeps the task", async ({ page }) => {
	const state: State = { proposals: [], confirmed: [], stale: false, undos: [madeTask], undone: [], conflict: true };
	await open(page, "/t/ten_a/", state);
	const card = page.getByRole("article", { name: "New task" });
	await card.getByRole("button", { name: "Undo" }).click();
	await expect(card.getByRole("alert")).toHaveText("This can't be undone now: someone else is on it, or something since depends on it.");
	await expect(card.getByRole("button", { name: "Undo" })).toHaveCount(0);
	expect(state.undone).toEqual([]);
});

test("Done for you reads in Chinese", async ({ page }) => {
	await open(page, "/t/ten_a/", { proposals: [], confirmed: [], stale: false, undos: [madeTask], language: "zh-Hans" });
	const done = page.locator("section", { has: page.getByRole("heading", { name: "已为您完成" }) });
	await expect(done.getByRole("article", { name: "新建任务" }).getByRole("button", { name: "撤销" })).toBeVisible();
});

const batch = { id: "group_1", title: "Hand both quotes to Bob" };
const groupDraft = (id: string, task: string, minutes: number) => ({ ...sendDraft, id, object: `collab:work_item:${task}`, created_at: iso(minutes), group: batch });

test("a batch of drafts is one card, and Confirm all applies them", async ({ page }) => {
	const state: State = { proposals: [groupDraft("prp_g1", "wi_1", 6), groupDraft("prp_g2", "wi_7", 5)], confirmed: [], stale: false };
	await open(page, "/t/ten_a/", state);
	const card = page.getByRole("article", { name: "Hand both quotes to Bob" });
	await expect(card.getByText("2 drafts")).toBeVisible();
	await expect(page.getByRole("article", { name: "Send" })).toHaveCount(0);
	await card.getByRole("button", { name: "Show each" }).click();
	await expect(card.getByRole("article", { name: "Send" })).toHaveCount(2);
	await card.getByRole("button", { name: "Confirm all" }).click();
	await expect(page.getByRole("article", { name: "Hand both quotes to Bob" })).toHaveCount(0);
	expect(state.confirmed).toEqual(["prp_g1", "prp_g2"]);
});

test("Confirm all names a draft whose task changed and keeps it, to confirm anyway", async ({ page }) => {
	const state: State = { proposals: [groupDraft("prp_g1", "wi_1", 6), groupDraft("prp_g2", "wi_7", 5)], confirmed: [], stale: false, staleInGroup: ["prp_g1"] };
	await open(page, "/t/ten_a/", state);
	const card = page.getByRole("article", { name: "Hand both quotes to Bob" });
	await card.getByRole("button", { name: "Confirm all" }).click();
	await expect(card.getByRole("alert").first()).toContainText("Send: this changed since it was drafted.");
	expect(state.confirmed).toEqual(["prp_g2"]);
	const kept = card.getByRole("article", { name: "Send" });
	await expect(kept).toHaveCount(1);
	await kept.getByRole("button", { name: "Confirm anyway" }).click();
	await expect(page.getByRole("article", { name: "Hand both quotes to Bob" })).toHaveCount(0);
	expect(state.confirmed).toEqual(["prp_g2", "prp_g1@4"]);
});
