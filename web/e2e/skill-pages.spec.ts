import { expect, test, type Page } from "@playwright/test";

// The skill screens and conversations without skill workflows (retire-skill-flows). Everything under /api is mocked,
// so this needs only the page. See docs/skills-ui.md.
const now = Date.now();
const ours = { agent: "assistant", name: "intake", kind: "custom", state: "published", version: 1, digest: "d1", content: { description: "Intake", body: "Ask who they are.", tools: [], keywords: [] }, updated_by: "usr_a", updated_at: new Date(now).toISOString() };

type Seen = { methods: string[]; published: unknown[] };

async function open(page: Page, path: string, seen: Seen = { methods: [], published: [] }) {
	// A conversation's event stream from an agent that still sends a skill flow's trace, which the page ignores.
	const trace = { skill: "weather", title: "Weather Forecast Workflow", mode: "deterministic", status: "completed", startedAt: now, steps: [] };
	await page.addInitScript((frames) => {
		const original = window.fetch;
		window.fetch = (input, init) => {
			const accept = new Headers(init?.headers).get("accept") ?? "";
			if (String(input).endsWith("/agent") && accept.includes("text/event-stream")) {
				const body = new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(frames)) });
				return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
			}
			return original(input, init);
		};
	}, [{ type: "snapshot", busy: false, inbox: [], tasks: [], flow: trace }, { type: "flow.updated", trace }].map((params) => `data: ${JSON.stringify({ params })}\n\n`).join(""));
	const session = { sessionId: "assistant.r0.1", profile: "chat", createdAt: now, lastActiveAt: now, busy: false, capabilities: ["steer"], metadata: { title: "Weather" }, flow: trace };
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const request = route.request();
		const { pathname } = new URL(request.url());
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_a", display_name: "Wei", sign_in_name: "wei", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "admin" }] });
		if (pathname === "/api/config") return json({ agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [], modules: [{ id: "agents", api_version: 1, features: [] }] });
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname === "/api/modules/agents/admin/skills") return json({ skills: [ours] });
		if (pathname === "/api/modules/agents/admin/skills/drafts") return json({ drafts: [] });
		if (pathname === "/api/modules/agents/admin/skills/assistant/intake/draft") return json({ kind: "custom", content: {}, base_version: 1, updated_at: new Date(now).toISOString() });
		if (pathname === "/api/modules/agents/admin/skills/assistant/intake") {
			if (request.method() === "PUT") {
				seen.published.push(request.postDataJSON());
				return json({ skill: { ...ours, version: 2 } });
			}
			return json({ skill: ours, versions: [{ version: 1, digest: "d1", content: ours.content, actor: "usr_a", reason: "", at: ours.updated_at }] });
		}
		if (pathname === "/api/modules/agents/admin/policy") return json({ policy: { rules: [] } });
		if (pathname.startsWith("/api/modules/") || pathname.startsWith("/api/org/")) return json({ items: [], members: [] });
		if (request.method() === "GET") return route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
		const method = request.headers()["agent-method"] ?? "";
		seen.methods.push(method);
		const result =
			method === "skills.list"
				? { skills: [{ name: "weather", description: "Weather and forecasts", tools: ["weather:*"] }, { name: "intake", description: "Intake", tools: [], source: { kind: "custom", version: 1, digest: "d1" } }] }
				: method === "skills.get"
					? { skill: { name: "weather", description: "Weather and forecasts", tools: ["weather:*"], keywords: ["weather"], body: "Resolve the place, then call the forecast tool.", files: [] } }
					: method === "skills.tools"
						? { tools: [] }
						: method === "session.list"
							? { sessions: [session] }
							: method === "session.get"
								? { ...session, parked: 0, usage: {}, tasks: [] }
								: method === "session.messages"
									? { messages: [{ id: 1, role: "user", text: "Weather in Paris?" }, { id: 2, role: "tool", callId: "c1", name: "get_forecast", isError: false }, { id: 3, role: "assistant", text: "Sunny, 21°C.", stopReason: "stop" }] }
									: method === "agents.list"
										? { agents: [{ name: "assistant" }] }
										: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
	await page.goto(path);
}

test("the tenant's own skill has no Workflow tab, and Publish sends no flow", async ({ page }) => {
	const seen: Seen = { methods: [], published: [] };
	await open(page, "/t/ten_a/skills/assistant/intake", seen);
	await expect(page.getByTestId("skill-page")).toBeVisible();
	await expect(page.getByRole("tab")).toHaveText(["Overview", "Instructions", "Files", "Tools", "History"]);
	await page.getByTestId("skill-tab-instructions").click();
	await page.getByTestId("skill-body").fill("Ask who they are, and what they need.");
	await page.getByTestId("skill-publish").click();
	await expect.poll(() => seen.published.length).toBe(1);
	const sent = seen.published[0] as { kind: string; content: Record<string, unknown> };
	expect(sent.kind).toBe("custom");
	expect(sent.content).not.toHaveProperty("flow");
	expect(sent.content.body).toBe("Ask who they are, and what they need.");
	expect(seen.methods).not.toContain("skills.checkFlow");
});

test("a built-in skill is read only, and points to the agent's Customize page", async ({ page }) => {
	await open(page, "/t/ten_a/skills/assistant/weather");
	await expect(page.getByTestId("skill-page")).toBeVisible();
	await expect(page.getByTestId("skill-page").locator(".skills-kind")).toHaveText("Built-in");
	await expect(page.getByRole("tab")).toHaveText(["Overview", "Instructions", "Files", "Tools", "History"]);
	await expect(page.getByTestId("skill-publish")).toHaveCount(0);
	await expect(page.getByTestId("skill-turn-off")).toHaveCount(0);
	await expect(page.getByTestId("skill-customize-link")).toHaveAttribute("href", "/t/ten_a/agents/assistant");
	await page.getByTestId("skill-tab-instructions").click();
	await expect(page.getByTestId("skill-body")).toHaveCount(0);
	await expect(page.getByText("Resolve the place, then call the forecast tool.")).toBeVisible();
});

test("the library shows Built-in and Ours only", async ({ page }) => {
	await open(page, "/t/ten_a/skills");
	await expect(page.getByTestId("skill-row-weather").locator(".skills-kind")).toHaveText("Built-in");
	await expect(page.getByTestId("skill-row-intake").locator(".skills-kind")).toHaveText("Ours");
	await expect(page.getByTestId("skill-row-intake")).toContainText("Live");
	await expect(page.getByText("Customized")).toHaveCount(0);
});

test("a conversation shows its tool calls, and no workflow, even when the agent sends a trace", async ({ page }) => {
	await open(page, "/t/ten_a/c/assistant.r0.1");
	await expect(page.getByRole("paragraph").filter({ hasText: "Sunny, 21°C." })).toBeVisible();
	await expect(page.locator(".agent-flow-chip")).toHaveCount(0);
	await expect(page.locator(".conversation-head").getByRole("button", { name: "Workflow" })).toHaveCount(0);
	await page.locator(".conversation-head").getByRole("button", { name: "Results" }).click();
	await expect(page.locator(".results-tabs").getByRole("tab")).toHaveText(["Outputs", "Background work", "Activity"]);
	await page.locator(".results-tabs").getByRole("tab", { name: "Activity" }).click();
	await expect(page.locator(".results-body")).toContainText("get_forecast");
});

test("an old Workflows link doesn't open Skills", async ({ page }) => {
	await open(page, "/t/ten_a/workflows");
	await page.waitForTimeout(500);
	await expect(page.getByTestId("skills-library")).toHaveCount(0);
	await open(page, "/workflows");
	await page.waitForTimeout(500);
	await expect(page.getByTestId("skills-library")).toHaveCount(0);
});
