import { describe, expect, it } from "vitest";
import { type Control, controlHref, controlReduce, endedText, isHandBack, keyInput, pictureOf, textInputs } from "./control.ts";

const t = (key: string) => key;
const press = (over: Partial<KeyboardEvent>) => ({ key: "a", code: "KeyA", keyCode: 65, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false, ...over });

describe("control of a browser", () => {
	it("connects to the owner's route, a test chat's to its simulated workspace", () => {
		expect(controlHref("ti.r0.1", false, "https://t10.test")).toBe("wss://t10.test/api/modules/sandbox/me/workspaces/ti.r0.1/browser/control");
		expect(controlHref("a/b", true, "http://127.0.0.1:8083")).toBe("ws://127.0.0.1:8083/api/modules/sandbox/me/workspaces/a%2Fb/browser/control?simulated=true");
	});

	it("sends keys as they are, Command as Ctrl, and leaves the rest to the input method and the person's browser", () => {
		expect(keyInput("down", press({ key: "A", shiftKey: true }))).toEqual({ type: "key", kind: "down", key: "A", code: "KeyA", keyCode: 65, mods: 8 });
		expect(keyInput("down", press({ metaKey: true }))).toMatchObject({ key: "a", mods: 2 });
		for (const mine of [press({ key: "v", metaKey: true }), press({ key: "t", ctrlKey: true }), press({ key: "Process", keyCode: 229 }), press({ isComposing: true }), press({ key: "Dead" }), press({ key: "Meta", metaKey: true })]) {
			expect(keyInput("down", mine)).toBeUndefined();
		}
		expect(isHandBack(press({ key: "Enter", ctrlKey: true, altKey: true }))).toBe(true);
		expect(isHandBack(press({ key: "Enter", ctrlKey: true }))).toBe(false);
	});

	it("splits a long paste without breaking a character", () => {
		expect(textInputs("")).toEqual([]);
		const long = "😀".repeat(12_000);
		const parts = textInputs(long);
		expect(parts).toHaveLength(2);
		expect(parts.map((p) => p.text).join("")).toBe(long);
	});

	it("reads a picture's size and its JPEG", () => {
		const got = pictureOf(new Uint8Array([5, 0, 3, 32, 255, 216]).buffer);
		expect(got).toMatchObject({ width: 1280, height: 800 });
		expect(got?.jpeg.size).toBe(2);
		expect(pictureOf(new ArrayBuffer(3))).toBeUndefined();
	});

	it("follows a hold, and says why it ended unless the person ended it", () => {
		let state: Control = controlReduce({ phase: "off", ended: "idle" }, { type: "taking" });
		expect(state).toEqual({ phase: "taking" });
		state = controlReduce(state, { type: "taken" });
		state = controlReduce(state, { type: "dialog", kind: "confirm", message: "Sure?", value: "" });
		expect(state.dialog?.message).toBe("Sure?");
		expect(controlReduce(state, { type: "answered" }).dialog).toBeUndefined();
		state = controlReduce(state, { type: "lost" });
		expect(state).toMatchObject({ phase: "lost", dialog: undefined });
		expect(controlReduce(state, { type: "end", reason: "moved" })).toEqual({ phase: "off", ended: "moved" });
		expect(endedText("released", t)).toBeUndefined();
		expect(endedText("moved", t)).toBe("You took control in another tab.");
	});
});
