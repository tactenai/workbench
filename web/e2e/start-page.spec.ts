import { expect, test, type Page } from "@playwright/test";

// The tenant's Start page card in Administration → Organization. Everything under /api is mocked; the auth service
// decides the start place itself (auth-server docs/sign-in-and-landing.md, section 8).
type Tenant = { start_app: string; default_app: string; start_apps: { id: string; label: string; label_zh: string }[] };

async function open(page: Page, tenant: Tenant, sent: unknown[]) {
	// The page checks its sign-in on use; this one has none, so the check says it still holds.
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", async (route) => {
		const request = route.request();
		const { pathname } = new URL(request.url());
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_a", display_name: "Wei", sign_in_name: "wei", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "admin" }] });
		if (pathname === "/api/config") return json({ agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [], modules: [] });
		if (pathname === "/api/org/ten_a") {
			if (request.method() === "PATCH") {
				const change = request.postDataJSON() as { start_app: string };
				sent.push(change);
				tenant.start_app = change.start_app;
			}
			return json({ id: "ten_a", name: "Acme", status: "active", require_mfa: false, ...tenant });
		}
		if (pathname.startsWith("/api/org/")) return json({ members: [], units: [], records: [] });
		if (pathname.startsWith("/api/modules/")) return json({});
		return json({ jsonrpc: "2.0", id: 1, result: {} });
	});
	await page.goto("/t/ten_a/admin?tab=organization");
}

test("an admin sets where members start", async ({ page }) => {
	const sent: unknown[] = [];
	await open(page, { start_app: "", default_app: "crm", start_apps: [{ id: "crm", label: "CRM", label_zh: "客户" }] }, sent);
	const choice = page.getByRole("combobox", { name: "Start page" });
	await expect(choice).toHaveValue("");
	await expect(choice.locator("option")).toHaveText(["Deployment default (CRM)", "Workbench", "CRM"]);
	await choice.selectOption("workbench");
	await expect.poll(() => sent).toEqual([{ start_app: "workbench" }]);
	await expect(choice).toHaveValue("workbench");
});

test("a saved app that's gone says so", async ({ page }) => {
	await open(page, { start_app: "old", default_app: "workbench", start_apps: [{ id: "crm", label: "CRM", label_zh: "客户" }] }, []);
	await expect(page.getByRole("combobox", { name: "Start page" })).toHaveValue("old");
	await expect(page.getByRole("option", { name: "old (no longer available)" })).toBeAttached();
});

test("no apps: the card shows Workbench, and can't be changed", async ({ page }) => {
	await open(page, { start_app: "", default_app: "workbench", start_apps: [] }, []);
	const choice = page.getByRole("combobox", { name: "Start page" });
	await expect(choice).toBeDisabled();
	await expect(choice).toHaveValue("workbench");
	await expect(page.getByText("This deployment has no other app yet")).toBeVisible();
});
