import type { SessionTool } from "../types.ts";
import { root, simulated } from "./api.ts";

/**
 * The live view of a conversation's browser, from t10-sandbox's `GET …/browser/live`: Server-Sent Events of the page,
 * frames and the agent's steps. Nothing here sends anything to the page.
 */

/** Where a conversation's browser streams from: a test chat's from its simulated workspace. */
export const liveHref = (sessionId: string, simulate: boolean) =>
	`${root}/me/workspaces/${encodeURIComponent(sessionId)}/browser/live${simulate ? "?simulated=true" : ""}`;

/** Whether a tool call is one of the browser's: `browser_navigate`, or with a server's prefix. */
export const isBrowserTool = (name: string) => /(^|[^a-z])browser_[a-z_]+$/.test(name);

export { simulated };

export type { SessionTool };

export type Step = {
	tool: string;
	state: "start" | "done" | "refused" | "failed";
	target?: string;
	key?: string;
	direction?: string;
	action?: string;
};

/** Why a stream ended. */
export type EndReason = "not_open" | "closed" | "stopped" | "time" | "unavailable";

export type Live = {
	/** connecting until the first event; live while frames come; ended with why. */
	status: "idle" | "connecting" | "live" | "ended";
	reason?: EndReason;
	url?: string;
	title?: string;
	tabs?: number;
	/** The newest frame, as a data: URL. */
	frame?: string;
	width?: number;
	height?: number;
	step?: Step;
};

export type LiveEvent =
	| { type: "connecting" }
	| { type: "page"; url: string; title: string; tabs: number }
	| { type: "frame"; jpeg: string; width: number; height: number }
	| ({ type: "step" } & Step)
	| { type: "end"; reason: EndReason };

/** The view after one event. A new stream keeps the last picture until its own first frame. */
export function liveReduce(state: Live, event: LiveEvent): Live {
	switch (event.type) {
		case "connecting":
			return { ...state, status: "connecting", reason: undefined };
		case "page":
			return { ...state, status: "live", url: event.url, title: event.title, tabs: event.tabs };
		case "frame":
			return { ...state, status: "live", frame: `data:image/jpeg;base64,${event.jpeg}`, width: event.width, height: event.height };
		case "step": {
			const { type: _, ...step } = event;
			return { ...state, status: "live", step };
		}
		case "end":
			return { ...state, status: "ended", reason: event.reason };
	}
}

/** Whether the view should connect again by itself after this end: only after its 10 minutes. */
export const reconnects = (reason: EndReason | undefined) => reason === "time";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** What the agent is doing, in people's words. Typed text is never in a step. */
export function stepLabel(step: Step, t: Translate): string {
	const target = step.target ?? "";
	switch (step.tool) {
		case "navigate":
			return t("Opening {target}", { target });
		case "snapshot":
			return t("Reading the page");
		case "screenshot":
			return t("Taking a screenshot");
		case "scroll":
			return target !== "" ? t("Scrolling to “{target}”", { target }) : step.direction === "up" ? t("Scrolling up") : t("Scrolling down");
		case "wait_for":
			return target !== "" ? t("Waiting for “{target}”", { target }) : t("Waiting a moment");
		case "back":
			return t("Going back");
		case "tabs":
			return t("Switching tabs");
		case "click":
			return target !== "" ? t("Clicking “{target}”", { target }) : t("Clicking");
		case "type":
			return target !== "" ? t("Typing into “{target}”", { target }) : t("Typing");
		case "select":
			return target !== "" ? t("Choosing in “{target}”", { target }) : t("Choosing");
		case "press": {
			const key = step.key ?? "Enter";
			return t("Pressing {key}", { key });
		}
		case "download":
			return t("Downloading");
		default:
			return t("Working in the browser");
	}
}

/** The word after a finished step, when it didn't simply work. */
export function stepOutcome(step: Step, t: Translate): string | undefined {
	if (step.state === "refused") return t("Refused: nothing was sent");
	if (step.state === "failed") return t("Didn't work");
	return undefined;
}

/** What the panel says over or instead of the picture. */
export function liveStatus(live: Live, t: Translate): string {
	if (live.status === "ended") {
		if (live.reason === "not_open") return t("The browser isn't open");
		if (live.reason === "unavailable") return t("Live view isn't available here");
		if (live.reason === "time") return t("Connecting…");
		return t("Closed");
	}
	if (live.status === "live") return t("Live now");
	return t("Connecting…");
}
