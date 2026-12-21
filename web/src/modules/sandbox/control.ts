import { root } from "./api.ts";

/**
 * A person using their conversation's browser, over t10-sandbox's `GET …/browser/control` WebSocket: their input goes
 * out as JSON text, and the page comes back as events and as binary pictures. What they type is never kept here.
 */

/** Where control of a conversation's browser is taken. */
export const controlHref = (sessionId: string, simulate: boolean, origin: string) =>
	`${origin.replace(/^http/, "ws")}${root}/me/workspaces/${encodeURIComponent(sessionId)}/browser/control${simulate ? "?simulated=true" : ""}`;

/** Why control ended. `dropped` and `refused` are this side's: the connection was lost, or never opened. */
export type ControlEnd =
	| "released" | "moved" | "idle" | "time" | "busy" | "restart_needed" | "not_open" | "closed" | "stopped" | "unavailable" | "takeover_off" | "dropped" | "refused";

export type Menu = { options: { text: string; selected?: boolean; disabled?: boolean }[]; multiple: boolean; x: number; y: number; width: number; height: number; viewport: { width: number; height: number } };
export type PageDialog = { kind: "alert" | "confirm" | "prompt"; message: string; value: string };
export type Notice = "chooser" | "refused" | "not_loaded" | "download";

export type Control = {
	/** taking until the browser is the person's; lost while the connection is made again. */
	phase: "off" | "taking" | "held" | "lost";
	ended?: ControlEnd;
	url?: string;
	title?: string;
	tabs?: number;
	menu?: Menu;
	dialog?: PageDialog;
	notice?: Notice;
	path?: string;
};

export type ControlEvent =
	| { type: "taking" }
	| { type: "taken" }
	| { type: "lost" }
	| { type: "page"; url: string; title: string; tabs: number }
	| ({ type: "select" } & Menu)
	| ({ type: "dialog" } & PageDialog)
	| { type: "chooser" }
	| { type: "refused"; test: boolean }
	| { type: "not_loaded" }
	| { type: "download"; path: string }
	| { type: "answered" }
	| { type: "end"; reason: ControlEnd };

export function controlReduce(state: Control, event: ControlEvent): Control {
	switch (event.type) {
		case "taking":
			return { phase: "taking" };
		case "taken":
			return { ...state, phase: "held", ended: undefined };
		case "lost":
			return { ...state, phase: "lost", menu: undefined, dialog: undefined };
		case "page":
			return { ...state, url: event.url, title: event.title, tabs: event.tabs, ...(event.url === state.url ? {} : { notice: undefined }) };
		case "select": {
			const { type: _, ...menu } = event;
			return { ...state, menu };
		}
		case "dialog": {
			const { type: _, ...dialog } = event;
			return { ...state, dialog };
		}
		case "answered":
			return { ...state, menu: undefined, dialog: undefined, notice: undefined };
		case "chooser":
		case "refused":
		case "not_loaded":
			return { ...state, notice: event.type };
		case "download":
			return { ...state, notice: "download", path: event.path };
		case "end":
			return { phase: "off", ended: event.reason };
		default:
			return state;
	}
}

type Keys = Pick<KeyboardEvent, "key" | "code" | "keyCode" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "repeat" | "isComposing">;

/** The modifiers of an event. The page runs on Linux, where Ctrl does what a Mac's Command does. */
export const mods = (e: Pick<Keys, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">) => (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0);

/** Hands the browser back from the keyboard, since every other key goes to the page. */
export const isHandBack = (e: Keys) => e.ctrlKey && e.altKey && e.key === "Enter";

/** Copying stays out: the page's clipboard would outlive the hold. With Ctrl or Command, only what edits or moves in the page goes to it; the rest stays the person's own browser's. */
const SHORTCUTS = new Set(["a", "z", "y", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Backspace", "Delete", "Home", "End"]);

/** What a key sends, or undefined for one that an input method, a paste or the person's browser takes. */
export function keyInput(kind: "down" | "up", e: Keys): Record<string, unknown> | undefined {
	if (e.isComposing || e.keyCode === 229 || e.key === "Dead" || e.key === "Unidentified" || e.key === "Process") return undefined;
	if (kind === "down" && (e.ctrlKey || e.metaKey) && e.key !== "Control" && e.key !== "Meta" && !SHORTCUTS.has(e.key.length === 1 ? e.key.toLowerCase() : e.key)) return undefined;
	// Command itself would only leave a key held down over there.
	if (e.key === "Meta") return undefined;
	return { type: "key", kind, key: e.key, code: e.code, keyCode: e.keyCode, mods: mods(e), ...(e.repeat ? { repeat: true } : {}) };
}

/** A paste or a composed text in messages the socket takes, at most 100,000 characters in all. */
export function textInputs(text: string): { type: "text"; text: string }[] {
	const out: { type: "text"; text: string }[] = [];
	const letters = Array.from(text.slice(0, 100_000));
	for (let i = 0; i < letters.length; i += 10_000) out.push({ type: "text", text: letters.slice(i, i + 10_000).join("") });
	return out;
}

/** A binary message: width and height in two bytes each, then the JPEG. */
export function pictureOf(data: ArrayBuffer): { width: number; height: number; jpeg: Blob } | undefined {
	if (data.byteLength < 5) return undefined;
	const view = new DataView(data);
	return { width: view.getUint16(0), height: view.getUint16(2), jpeg: new Blob([data.slice(4)], { type: "image/jpeg" }) };
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Why control ended, for the person; nothing after they handed back themselves. */
export function endedText(reason: ControlEnd | undefined, t: Translate): string | undefined {
	switch (reason) {
		case undefined:
		case "released":
			return undefined;
		case "moved":
			return t("You took control in another tab.");
		case "idle":
			return t("Control ended after 5 minutes without input.");
		case "time":
			return t("Control ended after 30 minutes. Take control again to carry on.");
		case "busy":
			return t("The agent is in the middle of a step. Try again in a moment.");
		case "restart_needed":
			return t("This browser was opened before an update. Ask the agent to open the page again in a few minutes.");
		case "dropped":
			return t("The connection was lost, so the agent has the browser again.");
		case "takeover_off":
			return t("An admin turned off taking control of this agent's browser.");
		case "not_open":
		case "closed":
		case "stopped":
			return t("The browser closed.");
		default:
			return t("The browser can't be controlled now.");
	}
}

export function noticeText(control: Control, t: Translate): string | undefined {
	switch (control.notice) {
		case "chooser":
			return t("Files can't be chosen here. Attach the file in the chat and ask the agent to upload it.");
		case "refused":
			return t("This is a test chat: nothing was sent.");
		case "not_loaded":
			return t("The page didn't load. Check the address, and whether the agent may reach that site.");
		case "download":
			return t("Saved in the conversation's files: {path}", { path: control.path ?? "" });
		default:
			return undefined;
	}
}
