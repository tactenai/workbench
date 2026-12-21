import { describe, expect, it } from "vitest";
import { isClosed, openable, type Step, isBrowserTool, liveHref, liveReduce, liveStatus, reconnects, stepLabel, stepOutcome, type Live } from "./live.ts";

const t = (key: string, vars?: Record<string, string | number>) => key.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));

describe("live view", () => {
	it("streams from the owner's route, a test chat's from its simulated workspace", () => {
		expect(liveHref("ti.r0.1", false)).toBe("/api/modules/sandbox/me/workspaces/ti.r0.1/browser/live");
		expect(liveHref("ti/r0", true)).toBe("/api/modules/sandbox/me/workspaces/ti%2Fr0/browser/live?simulated=true");
	});

	it("knows the browser's tool calls", () => {
		expect(isBrowserTool("browser_navigate")).toBe(true);
		expect(isBrowserTool("workspace__browser_click")).toBe(true);
		expect(isBrowserTool("workspace_exec")).toBe(false);
		expect(isBrowserTool("my_browser_thing_x")).toBe(true);
		expect(isBrowserTool("browserless")).toBe(false);
	});

	it("keeps the page, the newest frame and the step, and the last picture when it ends", () => {
		let live: Live = { status: "idle" };
		live = liveReduce(live, { type: "connecting" });
		expect(liveStatus(live, t)).toBe("Connecting…");
		live = liveReduce(live, { type: "page", url: "https://quotes.toscrape.com/js/", title: "Quotes", tabs: 1 });
		live = liveReduce(live, { type: "frame", jpeg: "AAA", width: 1280, height: 800 });
		live = liveReduce(live, { type: "step", tool: "click", state: "start", target: "Next" });
		expect(live).toMatchObject({ status: "live", url: "https://quotes.toscrape.com/js/", tabs: 1, frame: "data:image/jpeg;base64,AAA" });
		expect(stepLabel(live.step!, t)).toBe("Clicking “Next”");
		live = liveReduce(live, { type: "end", reason: "closed" });
		expect(live.frame).toBe("data:image/jpeg;base64,AAA");
		expect(liveStatus(live, t)).toBe("Closed");
		expect(reconnects(live.reason)).toBe(false);
		expect(reconnects("time")).toBe(true);
		// A new stream keeps the last picture until its own first frame.
		expect(liveReduce(live, { type: "connecting" }).frame).toBe("data:image/jpeg;base64,AAA");
	});

	it("keeps the latest steps, each once, and what a closed browser was", () => {
		let live: Live = { status: "live" };
		const steps: Step[] = [
			{ tool: "navigate", state: "start", target: "https://a.test/" }, { tool: "navigate", state: "done" },
			{ tool: "click", state: "start", target: "Next" }, { tool: "click", state: "refused", target: "Next" }, { tool: "click", state: "refused", target: "Next" },
			{ tool: "click", state: "start", target: "Next" },
		];
		for (const step of steps) live = liveReduce(live, { type: "step", ...step });
		expect(live.steps).toEqual([
			{ tool: "navigate", state: "done", target: "https://a.test/" }, { tool: "click", state: "refused", target: "Next" }, { tool: "click", state: "start", target: "Next" },
		]);
		expect(isClosed(live)).toBe(false);
		expect(isClosed({ status: "ended", reason: "not_open" })).toBe(true);
		expect(liveStatus({ status: "ended", reason: "not_open", frame: "data:" }, t)).toBe("Closed");
		expect(openable("https://a.test/")).toBe("https://a.test/");
		expect(openable("javascript:alert(1)")).toBeUndefined();
	});

	it("says each step in people's words, and how a step that didn't simply work ended", () => {
		expect(stepLabel({ tool: "navigate", state: "start", target: "https://example.com/" }, t)).toBe("Opening https://example.com/");
		expect(stepLabel({ tool: "type", state: "start", target: "Search" }, t)).toBe("Typing into “Search”");
		expect(stepLabel({ tool: "press", state: "start", key: "Enter" }, t)).toBe("Pressing Enter");
		expect(stepLabel({ tool: "scroll", state: "start", direction: "up" }, t)).toBe("Scrolling up");
		expect(stepOutcome({ tool: "click", state: "refused", target: "Send" }, t)).toBe("Refused: nothing was sent");
		expect(stepOutcome({ tool: "click", state: "done" }, t)).toBeUndefined();
		expect(liveStatus({ status: "ended", reason: "not_open" }, t)).toBe("The browser isn't open");
	});
});
