import { expect, test, type Page } from "@playwright/test";

// Pictures in a conversation, against a stub harness: everything under /api is mocked, so this needs only the page.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const now = Date.now();

async function open(page: Page, capabilities: string[], asked: string[] = []) {
	// The session's event stream stays open, as a harness's does, so the composer isn't waiting to reconnect.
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
	const session = { sessionId: "assistant.r0.1", profile: "chat", createdAt: now, lastActiveAt: now, busy: false, capabilities, metadata: { title: "Meter" } };
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const { pathname } = new URL(route.request().url());
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_a", display_name: "Wei", sign_in_name: "wei", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "member" }] });
		if (pathname === "/api/config") return json({ agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [], modules: [] });
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname.startsWith("/api/modules/") || pathname.startsWith("/api/org/")) return json({ items: [] });
		if (route.request().method() === "GET") {
			return route.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n` });
		}
		const method = route.request().headers()["agent-method"] ?? "";
		asked.push(method);
		const result =
			method === "session.list"
				? { sessions: [session] }
				: method === "session.get"
					? session
					: method === "session.messages"
						? { messages: [{ id: 1, role: "user", text: "这是哪个水表?", images: 1, imageIds: ["img_1"], requestId: "r_old" }, { id: 2, role: "assistant", text: "3 号楼的水表。", stopReason: "stop" }] }
						: method === "session.image"
							? { mimeType: "image/png", data: PNG }
							: method === "agents.list"
								? { agents: [{ name: "assistant" }] }
								: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
	await page.goto("/t/ten_a/c/assistant.r0.1");
}

const file = (name: string, size = 0) => ({ name, mimeType: "image/png", buffer: Buffer.concat([Buffer.from(PNG, "base64"), Buffer.alloc(size)]) });

test("a sent picture shows as a thumbnail that opens full size", async ({ page }) => {
	const asked: string[] = [];
	await open(page, ["steer", "images"], asked);
	const thumbnail = page.getByRole("button", { name: "Image 1 of 1" });
	await expect(thumbnail.locator("img")).toHaveAttribute("src", `data:image/png;base64,${PNG}`);
	expect(asked).toContain("session.image");
	await thumbnail.click();
	const viewer = page.getByRole("dialog", { name: "Image" });
	await expect(viewer.locator("img")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(viewer).toHaveCount(0);
});

test("attaching keeps to 4 pictures of 5 MB", async ({ page }) => {
	await open(page, ["steer", "images"]);
	const input = page.locator(".composer input[type=file]");
	await input.setInputFiles([file("big.png", 5 << 20)]);
	await expect(page.getByText("big.png is over the 5 MB limit.")).toBeVisible();
	await input.setInputFiles(["1", "2", "3", "4", "5"].map((n) => file(`${n}.png`)));
	await expect(page.getByText("A message can carry at most 4 images. 5.png wasn't added.")).toBeVisible();
	await expect(page.locator(".composer .attachments li")).toHaveCount(4);
});

test("a harness without images offers no attaching", async ({ page }) => {
	await open(page, ["steer"]);
	await expect(page.locator(".composer textarea")).toBeVisible();
	await expect(page.getByRole("button", { name: "Attach an image" })).toHaveCount(0);
});
