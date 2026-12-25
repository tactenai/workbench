import { expect, test, type Page } from "@playwright/test";

// A tenant's own checks on an agent (the workspace's openspec workbench/tenant-hooks), against a fake agents module:
// everything under /api is mocked, so this needs only the page.

type World = {
	hooks: string[];
	published?: Record<string, unknown>;
	connectors?: unknown[];
	/** Every content saved as a draft or published, newest last. */
	drafts: Record<string, unknown>[];
	/** A refusal the next publish answers. */
	refuse?: string;
	disabled?: boolean;
};

const at = new Date(Date.now() - 60_000).toISOString();
const reads = { readOnlyHint: true };

function connector(id: string, title: string, live: Record<string, unknown> | null, change: Record<string, unknown> = {}) {
	const config = { url: "https://rules.example/mcp", auth: { kind: "none" }, tools: ["check_refund", "file_refund"], agents: ["ti"] };
	return {
		id, name: id, title, state: live === null ? "draft" : "published", version: 1, draft: config, discovered: null, generation: 1, credential: false, updated_by: "usr_a", updated_at: at,
		live: live === null ? null : { ...config, tool_defs: [{ name: "check_refund", input_schema: {}, annotations: reads }, { name: "file_refund", input_schema: {} }], ...live },
		checks: [], ...change,
	};
}

async function open(page: Page, path: string, world: World, language = "en") {
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const request = route.request();
		const { pathname } = new URL(request.url());
		const method = request.method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		const body = request.postData() ? (request.postDataJSON() as Record<string, unknown>) : undefined;
		const connectors = world.connectors ?? [];
		if (pathname === "/api/me") {
			return json({ user_id: "usr_a", display_name: "Alice", sign_in_name: "alice", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "admin" }] });
		}
		if (pathname === "/api/config") {
			return json({ agents: ["ti"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [], modules: [{ id: "agents", api_version: 1, features: [] }] });
		}
		if (pathname === "/api/preferences") return json({ language, languages: ["en", "zh-Hans"] });
		if (pathname === "/api/auto-apply") return json({ modules: [] });
		if (pathname === "/api/modules/agents/settings") {
			return json({ agents: [{ name: "ti", title: "Ti Assistant", customizable: true, picker: true }], default_agent: "ti", platform_default: "ti", disabled_agents: [] });
		}
		const view = (draft: unknown) => ({
			config: { agent: "ti", version: world.published ? 1 : 0, digest: "d", content: world.published ?? {}, updated_by: "usr_a", updated_at: at },
			draft, models: [], keep_tools: [], hooks: world.hooks, workspace_network_ceiling: "off",
		});
		if (pathname.endsWith("/admin/agents/ti/config/draft")) {
			const content = (body?.content ?? {}) as Record<string, unknown>;
			if (method === "PUT") world.drafts.push(content);
			return json(view({ content, base_version: 0, updated_at: at, problems: [] }));
		}
		if (pathname.endsWith("/admin/agents/ti/config")) {
			if (method === "PUT") {
				if (world.refuse !== undefined) return json({ error: "refused", message: world.refuse }, 422);
				world.published = body?.content as Record<string, unknown>;
			}
			return json(view(null));
		}
		if (pathname.endsWith("/admin/connectors")) return json({ connectors, sealing: true, agents: ["ti"] });
		if (pathname.includes("/admin/connectors/")) {
			if (pathname.endsWith("/publish") && world.refuse !== undefined) return json({ error: "refused", message: world.refuse }, 422);
			if (pathname.endsWith("/disable")) world.disabled = true;
			return json({ connector: connectors[0], versions: [], changes: [], agents: ["ti"], callback_url: "" });
		}
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname.startsWith("/api/modules/") || pathname.startsWith("/api/org/")) {
			return json({ items: [], people: [], units: [], agents: [], tools: [], skills: [], versions: [], teammates: [], connectors: [], members: [] });
		}
		if (method === "GET") return route.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n` });
		const call = request.headers()["agent-method"] ?? "";
		const session = { sessionId: "ti.r0.1", profile: "chat", createdAt: Date.now(), lastActiveAt: Date.now(), busy: false, capabilities: ["steer"], usage: { models: {} }, metadata: { simulate: true } };
		const result =
			call === "agents.list" ? { agents: [{ name: "ti", title: "Ti Assistant" }] }
			: call === "session.list" ? { sessions: [] }
			: call === "session.get" || call === "session.create" ? session
			: call === "session.messages" ? { messages: [] }
			: call === "skills.tools" ? { tools: [{ name: "refund_create", server: "crm", tool: "refund_create", description: "", owner: "crm" }] }
			: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
	await page.goto(path);
}

const both = ["before_tool_call", "before_prompt"];
const agentPage = "/t/ten_a/agents/ti";

test("no tab where the platform allows no check", async ({ page }) => {
	await open(page, agentPage, { hooks: [], drafts: [] });
	await expect(page.getByTestId("agent-tab-instructions")).toBeVisible();
	await expect(page.getByTestId("agent-tab-checks")).toHaveCount(0);
});

test("a check on refunds: only what can work is offered, and it's saved and published", async ({ page }) => {
	const world: World = {
		hooks: both, drafts: [],
		connectors: [connector("rules", "Rules", {}), connector("mine", "Personal", { auth: { kind: "oauth_user" } }), connector("new", "Unfinished", null)],
	};
	await open(page, agentPage, world);
	await page.getByTestId("agent-instructions").fill("Be brief.");
	await page.getByTestId("agent-tab-checks").click();
	await page.getByTestId("checks-add-before_tool_call").click();
	const card = page.getByTestId("check-before_tool_call");
	await expect(card.getByTestId("check-connector").locator("option", { hasText: "Personal (each person signs in to it)" })).toHaveAttribute("disabled", "");
	await expect(card.getByTestId("check-connector").locator("option", { hasText: "Unfinished (not published)" })).toHaveAttribute("disabled", "");
	await card.getByTestId("check-connector").selectOption("rules");
	await expect(card.getByTestId("check-tool").locator("option", { hasText: "file_refund (doesn't say it only reads)" })).toHaveAttribute("disabled", "");
	await card.getByTestId("check-tool").selectOption("check_refund");
	await card.getByTestId("check-match-add").selectOption("crm:refund_create");
	await card.getByTestId("check-arguments").fill("amount\n");
	await expect(card.getByTestId("check-stop")).toBeChecked();
	await expect(card.getByTestId("check-leaves")).toContainText("Each covered call goes to Rules");
	const hook = { id: "check-1", on: "before_tool_call", connector: "rules", tool: "check_refund", match: ["crm:refund_create"], arguments: ["amount"], onFailure: "block" };
	await expect.poll(() => world.drafts.at(-1)).toEqual({ instructions: "Be brief.", hooks: [hook] });

	// The test chat says the check is real.
	await expect(page.getByTestId("agent-checks-real")).toHaveCount(0);
	await page.getByTestId("agent-test-toggle").click();
	await expect(page.getByTestId("agent-checks-real")).toBeVisible();

	// A refusal says why, and publishing works once it's gone.
	world.refuse = 'the connector "rules" isn\'t assigned to this agent';
	await page.getByTestId("agent-publish").click();
	await page.getByTestId("agent-publish-reason").fill("Refund limit");
	await page.getByTestId("agent-publish-confirm").click();
	await expect(page.getByText("isn't assigned to this agent")).toBeVisible();
	world.refuse = undefined;
	await page.getByTestId("agent-publish-confirm").click();
	await expect.poll(() => world.published).toEqual({ instructions: "Be brief.", hooks: [hook] });
});

test("a message check says every message leaves, and leaves the failure choice open; checks can be reordered", async ({ page }) => {
	const world: World = { hooks: both, drafts: [], connectors: [connector("rules", "Rules", {})] };
	await open(page, agentPage, world);
	await page.getByTestId("agent-tab-checks").click();
	await page.getByTestId("checks-add-before_tool_call").click();
	await page.getByTestId("checks-add-before_prompt").click();
	const card = page.getByTestId("check-before_prompt");
	await card.getByTestId("check-connector").selectOption("rules");
	await expect(card.getByTestId("check-leaves")).toContainText("Every message people send this agent goes to Rules");
	await expect(card.getByTestId("check-stop")).not.toBeChecked();
	await expect(card.getByTestId("check-go-on")).not.toBeChecked();
	await card.getByTestId("check-go-on").check();
	await card.getByTestId("check-in-calls").check();
	await card.getByTestId("check-up").click();
	await expect.poll(() => (world.drafts.at(-1)?.hooks as { on: string }[] | undefined)?.map((h) => h.on)).toEqual(["before_prompt", "before_tool_call"]);
	expect((world.drafts.at(-1)?.hooks as unknown[])[0]).toMatchObject({ onFailure: "allow", inCalls: true });
});

test("an answer check asks whether the answer waits, and about calls only then", async ({ page }) => {
	const world: World = { hooks: [...both, "on_final_answer"], drafts: [], connectors: [connector("rules", "Rules", {})] };
	await open(page, agentPage, world);
	await page.getByTestId("agent-tab-checks").click();
	await page.getByTestId("checks-add-on_final_answer").click();
	const card = page.getByTestId("check-on_final_answer");
	await card.getByTestId("check-connector").selectOption("rules");
	await card.getByTestId("check-tool").selectOption("check_refund");
	await expect(card.getByTestId("check-leaves")).toContainText("Every answer this agent gives goes to Rules");
	await expect(card.getByTestId("check-match")).toHaveCount(0);
	await expect(card.getByTestId("check-stop")).not.toBeChecked();
	await expect(card.getByTestId("check-show")).toBeChecked();
	await expect(card.getByTestId("check-hold-cost")).toContainText("may read");
	await expect(card.getByTestId("check-no-calls")).toBeVisible();
	await card.getByTestId("check-stop").check();
	await card.getByTestId("check-hold").check();
	await expect(card.getByTestId("check-hold-cost")).toContainText("People wait");
	await expect(card.getByTestId("check-calls-on")).not.toBeChecked();
	await expect(card.getByTestId("check-calls-off")).not.toBeChecked();
	const hook = { id: "check-1", on: "on_final_answer", connector: "rules", tool: "check_refund", onFailure: "block", hold: true };
	await expect.poll(() => world.drafts.at(-1)).toEqual({ hooks: [hook] });
	await card.getByTestId("check-calls-off").check();
	await expect.poll(() => world.drafts.at(-1)).toEqual({ hooks: [{ ...hook, inCalls: false }] });
	await card.getByTestId("check-show").check();
	const { hold: _, ...shown } = hook;
	await expect.poll(() => world.drafts.at(-1)).toEqual({ hooks: [shown] });
});

test("with no connector that can be one, it links to Connectors", async ({ page }) => {
	await open(page, agentPage, { hooks: both, drafts: [], connectors: [connector("new", "Unfinished", null)] }, "zh-Hans");
	await expect(page.getByTestId("agent-tab-checks")).toHaveText("检查");
	await page.getByTestId("agent-tab-checks").click();
	await expect(page.getByTestId("checks-no-connector").getByRole("link")).toHaveAttribute("href", /\/connectors$/);
	await expect(page.getByTestId("checks-add-before_prompt")).toHaveCount(0);
});

test("a check the platform no longer allows can still be taken out", async ({ page }) => {
	const world: World = { hooks: [], drafts: [], connectors: [], published: { hooks: [{ id: "old", on: "before_prompt", connector: "gone", tool: "x", onFailure: "allow" }] } };
	await open(page, agentPage, world);
	await page.getByTestId("agent-tab-checks").click();
	await expect(page.getByTestId("check-broken")).toBeVisible();
	await page.getByTestId("check-remove").click();
	await expect.poll(() => world.drafts.at(-1)).toEqual({});
});

test("the connector's page says who uses it, shows a refused publish, and warns before turning it off", async ({ page }) => {
	const world: World = { hooks: both, drafts: [], connectors: [connector("rules", "Rules", {}, { checks: [{ name: "Ti Assistant", tool: "check_refund" }] })] };
	await open(page, "/t/ten_a/connectors/rules", world);
	await expect(page.getByTestId("connector-checks")).toContainText("Ti Assistant, with check_refund");
	world.refuse = 'Ti Assistant uses "check_refund" as a check, so it has to stay published. Take the check out first.';
	await page.getByTestId("connector-publish").click();
	await expect(page.getByTestId("connector-error")).toContainText("Ti Assistant uses");
	await page.getByTestId("connector-disable").click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("will do what they say for no answer");
	expect(world.disabled).toBeUndefined();
	await dialog.getByRole("button", { name: "Turn off" }).click();
	await expect.poll(() => world.disabled).toBe(true);
});

for (const language of ["en", "zh-Hans"]) {
	test(`an answer a check sends back leaves the screen, and the next takes its place (${language})`, async ({ page }) => {
		await page.addInitScript(() => {
			const original = window.fetch;
			const streams: ReadableStreamDefaultController[] = [];
			const frame = (event: unknown) => new TextEncoder().encode(`data: ${JSON.stringify({ params: event })}\n\n`);
			window.fetch = (input, init) => {
				const accept = new Headers(init?.headers).get("accept") ?? "";
				if (!accept.includes("text/event-stream")) return original(input, init);
				const body = new ReadableStream({
					start(controller) {
						streams.push(controller);
						controller.enqueue(frame({ type: "snapshot", busy: false, inbox: [], tasks: [] }));
					},
				});
				return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
			};
			(window as unknown as { emit(event: unknown): void }).emit = (event) => {
				for (const stream of streams) stream.enqueue(frame(event));
			};
		});
		const emit = (event: Record<string, unknown>) => page.evaluate((e) => (window as unknown as { emit(event: unknown): void }).emit(e), event);
		await open(page, "/t/ten_a/c/ti.r0.1", { hooks: [], drafts: [] }, language);
		await expect(page.getByRole("textbox").first()).toBeVisible();
		await emit({ type: "run.started", submissionIds: [1] });
		await emit({ type: "text.delta", messageId: "m1", offset: 0, text: "It arrives on Monday." });
		await expect(page.getByText("It arrives on Monday.")).toBeVisible();
		await emit({ type: "message.end", messageId: "m1", text: "", stopReason: "withdrawn" });
		await expect(page.getByText("It arrives on Monday.")).toHaveCount(0);
		await expect(page.getByText(language === "en" ? "The answer is being corrected" : "正在修改回答")).toBeVisible();
		if (process.env.SHOTS !== undefined) await page.screenshot({ path: `${process.env.SHOTS}/corrected-${language}.png` });
		await emit({ type: "text.delta", messageId: "m2", offset: 0, text: "Dates are estimates." });
		await expect(page.getByText("The answer is being corrected")).toHaveCount(0);
		await emit({ type: "message.end", messageId: "m2", text: "Dates are estimates.", stopReason: "stop" });
		await expect(page.getByText("Dates are estimates.").first()).toBeVisible();
		await expect(page.getByText("It arrives on Monday.")).toHaveCount(0);
	});
}
