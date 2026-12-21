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

/** Why a stream ended. `lost` is this side's: it was live, and the connection dropped. */
export type EndReason = "not_open" | "closed" | "stopped" | "time" | "unavailable" | "lost";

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
	/** The latest steps, oldest first: a step that ended replaces its start. */
	steps?: Step[];
	/** Whether this person may take control of the browser, as their tenant's admins set for the agent. */
	control?: boolean;
	/** What the agent asked the person to do in the browser, until it goes on or they hand it back. */
	ask?: string;
	/** A person holds control: this one, in another tab. */
	person?: boolean;
};

export type LiveEvent =
	| { type: "connecting" }
	| { type: "page"; url: string; title: string; tabs: number }
	| { type: "frame"; jpeg: string; width: number; height: number }
	| ({ type: "step" } & Step)
	| { type: "control"; allowed: boolean }
	| { type: "ask"; reason: string }
	| { type: "person"; state: "start" | "end" }
	| { type: "end"; reason: EndReason };

const KEPT_STEPS = 12;

/** Whether the browser is gone, whatever the stream called it. */
export const isClosed = (live: Live) => live.status === "ended" && (live.reason === "closed" || live.reason === "stopped" || live.reason === "not_open");

/** An address a person may open in their own browser: a web page's only. */
export const openable = (url: string | undefined) => (url !== undefined && /^https?:\/\//i.test(url) ? url : undefined);

/** The view after one event. A new stream keeps the last picture until its own first frame. */
export function liveReduce(state: Live, event: LiveEvent): Live {
	switch (event.type) {
		case "connecting":
			return { ...state, status: "connecting", reason: undefined, ask: undefined, person: undefined };
		case "page":
			return { ...state, status: "live", url: event.url, title: event.title, tabs: event.tabs };
		case "frame":
			return { ...state, status: "live", frame: `data:image/jpeg;base64,${event.jpeg}`, width: event.width, height: event.height };
		case "step": {
			const { type: _, ...told } = event;
			const steps = state.steps ?? [];
			const before = steps[steps.length - 1];
			// A stream that connects again may tell the last step once more.
			const same = before !== undefined && before.tool === told.tool && (before.state === "start" || (before.state === told.state && before.target === told.target));
			const step: Step = same ? { ...before, ...told } : told;
			const kept = same ? steps.slice(0, -1) : steps;
			// Any call but asking means the agent goes on by itself.
			return { ...state, status: "live", step, steps: [...kept, step].slice(-KEPT_STEPS), ...(step.tool === "ask_person" ? {} : { ask: undefined }) };
		}
		case "control":
			return { ...state, control: event.allowed };
		case "ask":
			return { ...state, ask: event.reason };
		case "person":
			return { ...state, person: event.state === "start" };
		case "end":
			return { ...state, status: "ended", reason: event.reason, ask: undefined, person: undefined };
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
		case "ask_person":
			return t("Asking you to take control");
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
		if (live.reason === "not_open" && live.frame === undefined) return t("The browser isn't open");
		if (live.reason === "unavailable") return t("Live view isn't available here");
		if (live.reason === "time" || live.reason === "lost") return t("Connecting…");
		return t("Closed");
	}
	if (live.status === "live") return t("Live now");
	return t("Connecting…");
}
