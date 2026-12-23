import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CONSOLE_APP, Rail, type RailApp, WORKBENCH_APP } from "../kit/frame.tsx";
import { I18nProvider } from "../kit/i18n.tsx";

// The rail's top, as the shared kit draws it in every app: the logo, then the app's name, which opens the switcher.
// The open menu, its order and its keyboard are checked in the browser (e2e/modules.spec.ts).

// The language provider reads the browser's cookie and languages, which a server render has none of, and React warns
// that the menu's layout effect doesn't run there, which these checks don't need.
beforeAll(() => {
	vi.stubGlobal("document", { cookie: "", documentElement: {} });
	vi.stubGlobal("navigator", { languages: ["en"], language: "en" });
	vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterAll(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const current = { id: WORKBENCH_APP, label: "Workbench", href: "/t/ten_a/" };

function rail(apps: RailApp[], top: typeof current = current, children?: ReactNode): string {
	return renderToStaticMarkup(
		createElement(I18nProvider, { catalog: {}, children: createElement(Rail, { current: top, sections: null, apps, account: null, onCollapse: vi.fn(), children }) }),
	);
}

const workbench: RailApp = { id: WORKBENCH_APP, label: "Workbench", href: "/t/ten_a/" };
const consolePlace: RailApp = { id: CONSOLE_APP, label: "Platform console", href: "http://console" };

describe("the rail's top", () => {
	it("is the logo linking home, then the name", () => {
		const html = rail([workbench, consolePlace]);
		expect(html).toMatch(/<a class="brand-logo" href="\/t\/ten_a\/"[^>]*data-testid="rail-logo"><img class="logo" src="[^"]+"/);
		expect(html).toContain('<span class="switcher-name">Workbench</span>');
	});

	it("opens the switcher when there's somewhere else to go", () => {
		const html = rail([workbench, consolePlace]);
		expect(html).toContain('data-testid="app-switcher"');
		expect(html).toContain('aria-label="Switch app: Workbench"');
		expect(html).toContain('title="Workbench"');
	});

	it("is a plain name with nowhere else to go", () => {
		const html = rail([workbench]);
		expect(html).not.toContain("app-switcher");
		expect(html).not.toContain("aria-haspopup");
		expect(html).toContain('data-testid="rail-name"');
	});

	it("gives a long name in full on hover", () => {
		const long = "Property management and facilities";
		const html = rail([{ ...workbench, id: "pm", label: long }, workbench], { ...current, id: "pm", label: long });
		expect(html).toContain(`title="${long}"`);
	});

	it("shows a dot for another app's unread, never its own", () => {
		const deals: RailApp = { id: "deals", label: "Deals", href: "http://deals/t/ten_a/", unread: true };
		expect(rail([workbench, deals])).toContain("switcher-dot");
		expect(rail([{ ...workbench, unread: true }, { ...deals, unread: false }])).not.toContain("switcher-dot");
		expect(rail([workbench, { ...deals, unavailable: true }])).not.toContain("switcher-dot");
	});

	it("draws no Apps block", () => {
		expect(rail([workbench, consolePlace])).not.toContain("rail-apps");
	});
});
