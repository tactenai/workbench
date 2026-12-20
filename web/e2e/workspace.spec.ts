import { expect, test, type Page } from "@playwright/test";

// A conversation's workspace (the workspace's openspec workbench/files and agent-control/workspace-network specs),
// against a fake t10-sandbox and agents module: everything under /api is mocked, so this needs only the page.

type World = {
	/** The conversation's files, or undefined for a conversation with no workspace. */
	files?: { path: string; type: string; size: number; modified: string }[];
	metadata?: Record<string, unknown>;
	listed: number;
	ceiling?: "off" | "allowlist" | "public";
	published?: Record<string, unknown>;
	sent: { method: string; path: string; body?: unknown }[];
	capabilities?: string[];
	/** Uploads t10-sandbox took, by query, and agent calls with their parameters. */
	uploads?: string[];
	calls?: { method: string; params: Record<string, unknown> }[];
	/** The live view's answers, one per request, in order, and the requests' paths and queries. */
	live?: string[];
	watched?: string[];
	/** Whether the test chat's turn still runs. */
	busy?: boolean;
	language?: string;
};

const at = new Date(Date.now() - 60_000).toISOString();

async function open(page: Page, path: string, world: World) {
	// The agent's stream stays open, and the test pushes events into it.
	await page.addInitScript((frame) => {
		const original = window.fetch;
		window.fetch = (input, init) => {
			const accept = new Headers(init?.headers).get("accept") ?? "";
			if (String(input).endsWith("/agent") && accept.includes("text/event-stream")) {
				const body = new ReadableStream({
					start: (controller) => {
						controller.enqueue(new TextEncoder().encode(frame));
						(window as unknown as { push: (event: unknown) => void }).push = (event) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ params: event })}\n\n`));
					},
				});
				return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
			}
			return original(input, init);
		};
	}, `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n`);
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const request = route.request();
		const { pathname } = new URL(request.url());
		const method = request.method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname.endsWith("/browser/live")) {
			const url = new URL(request.url());
			world.watched?.push(url.pathname + url.search);
			return route.fulfill({ status: 200, contentType: "text/event-stream", body: world.live?.shift() ?? sse("end", { reason: "not_open" }) });
		}
		if (pathname === "/api/modules/sandbox/me/workspaces/ti.r0.1/uploads") {
			world.uploads?.push(new URL(request.url()).search);
			return json({ id: "upl_1", name: "sample.csv", path: "uploads/sample.csv", size: 8, mimeType: "text/csv", staged: true }, 201);
		}
		const body = request.postData() ? (request.postDataJSON() as Record<string, unknown>) : undefined;
		if (pathname === "/api/me") return json({ user_id: "usr_alice", display_name: "Alice", sign_in_name: "alice", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "admin" }] });
		if (pathname === "/api/config") {
			return json({
				agents: ["ti"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [],
				modules: [{ id: "sandbox", api_version: 1, features: [] }, { id: "agents", api_version: 1, features: [] }],
			});
		}
		if (pathname === "/api/preferences") return json({ language: world.language ?? "en", languages: ["en", "zh-Hans"] });
		if (pathname === "/api/auto-apply") return json({ modules: [] });
		if (pathname === "/api/modules/sandbox/me/workspaces/ti.r0.1/files") {
			world.listed++;
			return world.files === undefined ? json({ error: "not_found", message: "this conversation has no workspace" }, 404) : json({ files: world.files });
		}
		if (pathname === "/api/modules/sandbox/me/workspaces/ti.r0.1/file") {
			return route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "content-disposition": 'attachment; filename="summary.md"', "x-content-type-options": "nosniff" }, body: "# Summary\n" });
		}
		if (pathname === "/api/modules/agents/settings") {
			return json({ agents: [{ name: "ti", title: "Ti Assistant", customizable: true, picker: true }], default_agent: "ti", platform_default: "ti", disabled_agents: [] });
		}
		if (pathname === "/api/modules/agents/admin/agents/ti/config") {
			if (method === "PUT") {
				world.sent.push({ method, path: pathname, body });
				world.published = (body as { content: Record<string, unknown> }).content;
			}
			return json({
				config: { agent: "ti", version: world.published ? 1 : 0, digest: "d", content: world.published ?? {}, updated_by: "usr_alice", updated_at: at },
				draft: null, models: [], keep_tools: [], workspace_network_ceiling: world.ceiling ?? "off",
			});
		}
		if (pathname === "/api/modules/agents/admin/agents/ti/config/draft") {
			world.sent.push({ method, path: pathname, body });
			const content = (body as { content?: Record<string, unknown> } | undefined)?.content ?? {};
			return json({ config: { agent: "ti", version: 0, digest: "d", content: {}, updated_by: "", updated_at: at }, draft: { content, base_version: 0, updated_at: at, problems: [] }, models: [], keep_tools: [], workspace_network_ceiling: world.ceiling ?? "off" });
		}
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname.startsWith("/api/modules/") || pathname.startsWith("/api/org/")) return json({ items: [], people: [], units: [], agents: [], tools: [], skills: [], versions: [], teammates: [], connectors: [] });
		if (method === "GET") return route.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n` });
		const agentMethod = request.headers()["agent-method"] ?? "";
		const session = { sessionId: "ti.r0.1", profile: "chat", createdAt: Date.now(), lastActiveAt: Date.now(), busy: world.busy ?? false, capabilities: world.capabilities ?? ["steer"], metadata: world.metadata ?? { title: "Numbers" } };
		world.calls?.push({ method: agentMethod, params: (body?.params ?? {}) as Record<string, unknown> });
		const result =
			agentMethod === "agents.list" ? { agents: [{ name: "ti", title: "Ti Assistant" }] }
			: agentMethod === "session.list" ? { sessions: [session] }
			: agentMethod === "session.get" || agentMethod === "session.create" ? session
			: agentMethod === "session.messages" ? { messages: [] }
			: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
	await page.goto(path);
}

const sse = (event: string, data: Record<string, unknown>) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
// A JPEG of one white pixel.
const JPEG =
	"/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=";
const browsing = (title = "Quotes to Scrape", url = "https://quotes.toscrape.com/js/") =>
	sse("page", { type: "page", url, title, tabs: 1 }) +
	sse("frame", { type: "frame", jpeg: JPEG, width: 1280, height: 800 }) +
	sse("step", { type: "step", tool: "navigate", state: "start", target: url });

const push = async (page: Page, event: Record<string, unknown>) => {
	await page.waitForFunction(() => typeof (window as unknown as { push?: unknown }).push === "function");
	return pushNow(page, event);
};
const pushNow = (page: Page, event: Record<string, unknown>) => page.evaluate((e) => (window as unknown as { push: (event: unknown) => void }).push(e), event);

test.describe("A conversation's Files", () => {
	test("a file the agent writes appears without a reload, and downloads as a file", async ({ page }) => {
		const world: World = { files: [], listed: 0, sent: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		const button = page.getByTestId("workspace-files");
		await expect(button).toBeVisible();
		await button.click();
		const panel = page.getByRole("dialog", { name: "Files" });
		await expect(panel.getByText("No files yet")).toBeVisible();

		world.files = [
			{ path: "summary.md", type: "file", size: 2048, modified: at },
			{ path: "data", type: "dir", size: 0, modified: at },
			{ path: "data/numbers.csv", type: "file", size: 12, modified: at },
		];
		await push(page, { type: "tool.started", callId: "c1", name: "workspace:workspace_write", turnId: "t1" });
		await push(page, { type: "tool.finished", callId: "c1", isError: false, turnId: "t1" });
		await expect(panel.getByText("summary.md")).toBeVisible();
		await expect(panel.getByText("numbers.csv")).toBeVisible();
		await expect(button.locator(".badge")).toHaveText("2");

		const download = page.waitForEvent("download");
		await panel.getByRole("link", { name: "Download summary.md" }).click();
		expect((await download).suggestedFilename()).toBe("summary.md");
	});

	test("the browser's screenshots show under .browser and download", async ({ page }) => {
		const world: World = { files: [{ path: ".browser", type: "dir", size: 0, modified: at }, { path: ".browser/shot-1.png", type: "file", size: 48213, modified: at }, { path: "downloads", type: "dir", size: 0, modified: at }, { path: "downloads/report.pdf", type: "file", size: 9000, modified: at }], listed: 0, sent: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await page.getByTestId("workspace-files").click();
		const panel = page.getByRole("dialog", { name: "Files" });
		await expect(panel.getByText("shot-1.png")).toBeVisible();
		await expect(panel.getByText("report.pdf")).toBeVisible();
		const download = page.waitForEvent("download");
		await panel.getByRole("link", { name: "Download shot-1.png" }).click();
		await download;
	});

	test("long names show whole, so files that differ only at the end can be told apart", async ({ page }) => {
		const names = ["expense_slide.pptx", "expense_slide_with_invoice_breakdown_v2.pptx", "物业公司数字化转型方案与三年实施路线图（董事会汇报终稿）.pptx", `Invoice-${"VDU7JVQ2".repeat(9)}-0001.pdf`];
		const world: World = { files: [{ path: "outputs", type: "dir", size: 0, modified: at }, ...names.map((n) => ({ path: `outputs/${n}`, type: "file", size: 28_700, modified: at }))], listed: 0, sent: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await page.getByTestId("workspace-files").click();
		const panel = page.getByRole("dialog", { name: "Files" });
		for (const width of [1280, 390]) {
			await page.setViewportSize({ width, height: 900 });
			for (const name of names) {
				const shown = panel.getByText(name, { exact: true });
				await expect(shown).toBeVisible();
				expect(await shown.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === "inline")).toBe(true);
			}
			expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
			const box = await panel.boundingBox();
			expect(box !== null && box.x >= 0 && box.x + box.width <= width).toBe(true);
			await page.screenshot({ path: test.info().outputPath(`files-${width}.png`) });
		}
	});

	test("a conversation with no workspace shows no Files", async ({ page }) => {
		const world: World = { listed: 0, sent: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await expect.poll(() => world.listed).toBeGreaterThan(0);
		await expect(page.getByTestId("workspace-files")).toHaveCount(0);
	});

	test("a test chat of a draft shows no Files and asks for none", async ({ page }) => {
		const world: World = { files: [{ path: "hello.py", type: "file", size: 12, modified: at }], metadata: { title: "Test", configDraft: true, simulate: true }, listed: 0, sent: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await expect(page.getByRole("heading", { name: "Test" })).toBeVisible();
		await expect(page.getByTestId("workspace-files")).toHaveCount(0);
		expect(world.listed).toBe(0);
	});
});

test.describe("Workspace internet", () => {
	test("under an allowlist ceiling: off and listed sites only, and the list is published", async ({ page }) => {
		const world: World = { listed: 0, sent: [], ceiling: "allowlist" };
		await open(page, "/t/ten_a/agents/ti", world);
		await page.getByTestId("agent-tab-network").click();
		await expect(page.getByTestId("network-off")).toBeChecked();
		await expect(page.getByTestId("network-allowlist")).toBeVisible();
		await expect(page.getByTestId("network-public")).toHaveCount(0);
		await page.getByTestId("network-allowlist").check();
		await page.getByTestId("network-domains").fill("PyPI.org\n*.pythonhosted.org\n\n");
		await expect
			.poll(() => world.sent.filter((s) => s.path.endsWith("/draft") && s.method === "PUT").map((s) => JSON.stringify((s.body as { content: unknown }).content)).pop())
			.toBe(JSON.stringify({ workspaceNetwork: { mode: "allowlist", domains: ["pypi.org", "*.pythonhosted.org"] } }));
	});

	test("all public sites carries its warning", async ({ page }) => {
		const world: World = { listed: 0, sent: [], ceiling: "public" };
		await open(page, "/t/ten_a/agents/ti", world);
		await page.getByTestId("agent-tab-network").click();
		await page.getByTestId("network-public").check();
		await expect(page.getByRole("note")).toContainText("can send data to any public site");
	});

	test("with the ceiling off, the setting isn't shown", async ({ page }) => {
		const world: World = { listed: 0, sent: [], ceiling: "off" };
		await open(page, "/t/ten_a/agents/ti", world);
		await expect(page.getByTestId("agent-tab-instructions")).toBeVisible();
		await expect(page.getByTestId("agent-tab-network")).toHaveCount(0);
	});
});

test.describe("Web browsing", () => {
	test("choosing act on pages shows the warning, and is saved beside internet access", async ({ page }) => {
		const world: World = { listed: 0, sent: [], ceiling: "public" };
		await open(page, "/t/ten_a/agents/ti", world);
		await page.getByTestId("agent-tab-network").click();
		await expect(page.getByTestId("browsing-off")).toBeChecked();
		await page.getByTestId("network-public").check();
		await page.getByTestId("browsing-act").check();
		await expect(page.getByTestId("browsing-act-warning")).toContainText("can try to steer it into sending data");
		await expect(page.getByTestId("browsing-no-internet")).toHaveCount(0);
		await expect
			.poll(() => world.sent.filter((s) => s.path.endsWith("/draft") && s.method === "PUT").map((s) => JSON.stringify((s.body as { content: unknown }).content)).pop())
			.toBe(JSON.stringify({ workspaceNetwork: { mode: "public", browsing: "act" } }));
	});

	test("with internet off, read pages says the browser reaches no site", async ({ page }) => {
		const world: World = { listed: 0, sent: [], ceiling: "allowlist" };
		await open(page, "/t/ten_a/agents/ti", world);
		await page.getByTestId("agent-tab-network").click();
		await expect(page.getByTestId("network-off")).toBeChecked();
		await page.getByTestId("browsing-read").check();
		await expect(page.getByTestId("browsing-no-internet")).toContainText("can reach no site until workspace internet is on");
		await expect(page.getByTestId("browsing-act-warning")).toHaveCount(0);
		// Turning internet on keeps the choice and clears the note.
		await page.getByTestId("network-allowlist").check();
		await expect(page.getByTestId("browsing-read")).toBeChecked();
		await expect(page.getByTestId("browsing-no-internet")).toHaveCount(0);
	});
});

test.describe("A draft's test chat", () => {
	const csv = { name: "sample.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") };
	const openTest = async (page: Page, world: World) => {
		await open(page, "/t/ten_a/agents/ti", world);
		await page.getByRole("button", { name: /^Test/ }).first().click();
		await expect(page.getByTestId("skill-test")).toBeVisible();
	};

	test("takes a file into its throwaway workspace, and the message names it", async ({ page }) => {
		const world: World = { listed: 0, sent: [], capabilities: ["steer", "files"], metadata: { title: "Test", configDraft: true, simulate: true }, uploads: [], calls: [] };
		await openTest(page, world);
		await page.getByTestId("skill-test-file").setInputFiles([csv]);
		await expect(page.getByRole("button", { name: "Remove sample.csv" })).toBeVisible();
		await expect(page.getByTestId("skill-test-send")).toBeEnabled();
		expect(world.uploads).toEqual(["?name=sample.csv&simulated=true"]);
		await page.getByTestId("skill-test-input").fill("sum it");
		await page.getByTestId("skill-test-send").click();
		await expect.poll(() => world.calls?.filter((c) => c.method === "session.prompt").length).toBe(1);
		// One conversation for the file and the message, on the admin's draft.
		const created = world.calls?.filter((c) => c.method === "session.create") ?? [];
		expect(created).toHaveLength(1);
		expect(created[0]?.params.metadata).toMatchObject({ configDraft: true });
		expect(world.calls?.find((c) => c.method === "session.prompt")?.params.input).toEqual([
			{ type: "text", text: "sum it" },
			{ type: "file", uploadId: "upl_1", name: "sample.csv", path: "uploads/sample.csv", mimeType: "text/csv", size: 8, text: "a,b\n1,2\n" },
		]);
	});

	test("says so when the agent doesn't take files, and still sends text", async ({ page }) => {
		const world: World = { listed: 0, sent: [], uploads: [], calls: [] };
		await openTest(page, world);
		await page.getByTestId("skill-test-file").setInputFiles([csv]);
		await expect(page.getByText("This agent doesn't take files.")).toBeVisible();
		expect(world.uploads).toEqual([]);
		await page.getByTestId("skill-test-input").fill("hi");
		await page.getByTestId("skill-test-send").click();
		await expect.poll(() => world.calls?.find((c) => c.method === "session.prompt")?.params.input).toBe("hi");
	});
});

test.describe("A conversation's browser, live", () => {
	test("opens by itself when Ti starts browsing, and shows the page, its address and the step", async ({ page }) => {
		const world: World = { files: [], listed: 0, sent: [], live: [browsing()], watched: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await expect(page.getByTestId("workspace-files")).toBeVisible();
		await expect(page.getByTestId("workspace-browser")).toHaveCount(0);
		await push(page, { type: "tool.started", callId: "c1", name: "workspace:browser_navigate", turnId: "t1" });
		const panel = page.getByTestId("browser-panel");
		await expect(panel).toBeVisible();
		await expect(panel.getByTestId("browser-address")).toHaveText("https://quotes.toscrape.com/js/");
		await expect(panel.getByTestId("browser-frame")).toBeVisible();
		await expect(panel.getByTestId("browser-step")).toContainText("Opening https://quotes.toscrape.com/js/");
		expect(world.watched?.[0]).toBe("/api/modules/sandbox/me/workspaces/ti.r0.1/browser/live");

		// Only a picture: it takes no clicks, and nothing is sent to the page.
		const frame = panel.getByTestId("browser-frame");
		expect(await frame.evaluate((img) => getComputedStyle(img).pointerEvents)).toBe("none");
		const before = world.sent.length + (world.watched?.length ?? 0);
		await panel.click({ position: { x: 200, y: 200 } });
		expect(world.sent.length + (world.watched?.length ?? 0)).toBe(before);
	});

	test("stays closed once the person closes it, and shows the browser is busy", async ({ page }) => {
		const world: World = { files: [], listed: 0, sent: [], live: [browsing()], watched: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await push(page, { type: "tool.started", callId: "c1", name: "workspace:browser_navigate", turnId: "t1" });
		const panel = page.getByTestId("browser-panel");
		await expect(panel).toBeVisible();
		await panel.getByRole("button", { name: "Close" }).click();
		await expect(panel).toHaveCount(0);
		await push(page, { type: "tool.finished", callId: "c1", isError: false, turnId: "t1" });
		await push(page, { type: "tool.started", callId: "c2", name: "workspace:browser_click", turnId: "t1" });
		await expect(page.getByTestId("browser-active")).toBeVisible();
		await page.waitForTimeout(500);
		await expect(panel).toHaveCount(0);
		// Opening it again connects.
		await page.getByTestId("workspace-browser").click();
		await expect(panel).toBeVisible();
	});

	test("keeps the last picture, marked Closed, when the browser closes; after ten minutes it connects again", async ({ page }) => {
		const world: World = {
			files: [], listed: 0, sent: [], watched: [],
			live: [browsing() + sse("end", { reason: "time" }), browsing("Page 2") + sse("end", { reason: "closed" })],
		};
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await push(page, { type: "tool.started", callId: "c1", name: "workspace:browser_navigate", turnId: "t1" });
		const panel = page.getByTestId("browser-panel");
		await expect(panel.getByTestId("browser-status")).toHaveText("Closed");
		expect(world.watched).toHaveLength(2);
		await expect(panel.getByTestId("browser-frame")).toHaveAttribute("alt", "Page 2");
		await expect(panel.locator(".browser-closed")).toHaveText("Closed");
	});

	test("says the browser isn't open, and looks again while a browser call runs", async ({ page }) => {
		const world: World = { files: [], listed: 0, sent: [], watched: [], live: [sse("end", { reason: "not_open" }), browsing()] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await push(page, { type: "tool.started", callId: "c1", name: "workspace:browser_navigate", turnId: "t1" });
		const panel = page.getByTestId("browser-panel");
		await expect(panel.getByTestId("browser-frame")).toBeVisible({ timeout: 5000 });
		expect(world.watched?.length).toBeGreaterThanOrEqual(2);
	});

	test("in Chinese", async ({ page }) => {
		const world: World = { files: [], listed: 0, sent: [], language: "zh-Hans", live: [browsing() + sse("step", { type: "step", tool: "click", state: "refused", target: "Send" })], watched: [] };
		await open(page, "/t/ten_a/c/ti.r0.1", world);
		await push(page, { type: "tool.started", callId: "c1", name: "workspace:browser_click", turnId: "t1" });
		const panel = page.getByTestId("browser-panel");
		await expect(panel.getByTestId("browser-step")).toHaveText(/正在点击“Send”.*已拒绝/);
	});

	test("a test chat shows its simulated workspace's browser while its turn runs", async ({ page }) => {
		const world: World = { listed: 0, sent: [], calls: [], metadata: { title: "Test", configDraft: true, simulate: true }, ceiling: "public", busy: true, live: [browsing()], watched: [] };
		await open(page, "/t/ten_a/agents/ti", world);
		await page.getByRole("button", { name: /^Test/ }).first().click();
		await page.getByTestId("skill-test-input").fill("open the quotes page");
		await page.getByTestId("skill-test-send").click();
		const panel = page.getByTestId("skill-test").getByTestId("browser-panel");
		await expect(panel.getByTestId("browser-frame")).toBeVisible({ timeout: 8000 });
		expect(world.watched?.[0]).toBe("/api/modules/sandbox/me/workspaces/ti.r0.1/browser/live?simulated=true");
	});
});
