import { ArrowLeft, ArrowRight, Loader2, Plus, RotateCw } from "lucide-react";
import { type FormEvent, type MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { type Control, isHandBack, keyInput, type Menu, mods, noticeText, type PageDialog, textInputs } from "./control.ts";
import type { Picture } from "./useControl.ts";

const MOVE_MS = 30;
const BUTTONS = ["left", "middle", "right"] as const;

/**
 * The page while the person holds it: what they do on the picture goes to the page. A text field over the picture,
 * never seen, holds the focus, so an input method composes in it as in any field, and only finished text goes on.
 */
export function ControlScreen({ control, picture, send, answered, handBack }: { control: Control; picture?: Picture; send(input: Record<string, unknown>): void; answered(): void; handBack(): void }) {
	const { t } = useI18n();
	const screen = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const composing = useRef(false);
	const pressed = useRef(0);
	const moved = useRef<{ timer?: ReturnType<typeof setTimeout>; last?: { x: number; y: number; mods: number } }>({});
	const live = control.phase === "held";

	useEffect(() => {
		if (live && control.dialog === undefined && control.menu === undefined) field.current?.focus({ preventScroll: true });
	}, [live, control.dialog, control.menu]);

	const at = (e: { clientX: number; clientY: number }) => {
		const box = screen.current?.getBoundingClientRect();
		if (box === undefined || box.width === 0 || box.height === 0) return { x: 0, y: 0 };
		const part = (value: number) => Math.min(1, Math.max(0, value));
		return { x: part((e.clientX - box.left) / box.width), y: part((e.clientY - box.top) / box.height) };
	};
	const move = (e: MouseEvent | ReactMouseEvent) => {
		const state = moved.current;
		state.last = { ...at(e), mods: mods(e) };
		state.timer ??= setTimeout(() => {
			state.timer = undefined;
			if (state.last !== undefined) send({ type: "pointer", kind: "move", ...state.last, buttons: pressed.current, button: pressed.current & 1 ? "left" : "none" });
		}, MOVE_MS);
	};
	const flushMove = () => {
		clearTimeout(moved.current.timer);
		moved.current.timer = undefined;
	};
	const down = (e: ReactMouseEvent) => {
		e.preventDefault();
		const spot = at(e);
		// The input method's window opens beside the field.
		if (field.current !== null) Object.assign(field.current.style, { left: `${spot.x * 100}%`, top: `${spot.y * 100}%` });
		field.current?.focus({ preventScroll: true });
		const button = BUTTONS[e.button];
		if (button === undefined || !live) return;
		flushMove();
		pressed.current = e.buttons & 7;
		send({ type: "pointer", kind: "down", ...spot, button, buttons: pressed.current, clicks: Math.max(1, e.detail), mods: mods(e) });
		// The button may come up outside the picture.
		const drag = (event: MouseEvent) => move(event);
		const up = (event: MouseEvent) => {
			if (event.button !== e.button) return;
			window.removeEventListener("mousemove", drag);
			window.removeEventListener("mouseup", up);
			flushMove();
			pressed.current = event.buttons & 7;
			send({ type: "pointer", kind: "up", ...at(event), button, buttons: pressed.current, clicks: Math.max(1, e.detail), mods: mods(event) });
		};
		window.addEventListener("mousemove", drag);
		window.addEventListener("mouseup", up);
	};

	// React listens for the wheel passively, and this must keep the page behind from scrolling.
	useEffect(() => {
		const element = screen.current;
		if (element === null) return;
		let sum = { dx: 0, dy: 0 };
		let timer: ReturnType<typeof setTimeout> | undefined;
		const wheel = (e: WheelEvent) => {
			e.preventDefault();
			const unit = e.deltaMode === 1 ? 32 : 1;
			sum = { dx: sum.dx + e.deltaX * unit, dy: sum.dy + e.deltaY * unit };
			const spot = at(e);
			timer ??= setTimeout(() => {
				timer = undefined;
				send({ type: "wheel", ...spot, ...sum, mods: 0 });
				sum = { dx: 0, dy: 0 };
			}, MOVE_MS);
		};
		element.addEventListener("wheel", wheel, { passive: false });
		return () => {
			clearTimeout(timer);
			element.removeEventListener("wheel", wheel);
		};
	}, [send]); // eslint-disable-line react-hooks/exhaustive-deps

	const typed = () => {
		const element = field.current;
		if (element === null || composing.current || element.value === "") return;
		for (const input of textInputs(element.value)) send(input);
		element.value = "";
	};
	const notice = noticeText(control, t);
	return (
		<>
			<Bar control={control} send={send} />
			<div ref={screen} className="browser-screen held" onMouseDown={down} onMouseMove={(e) => pressed.current === 0 && live && move(e)} onContextMenu={(e) => e.preventDefault()} data-testid="browser-control">
				{picture !== undefined ? (
					<img src={picture.src} width={picture.width} height={picture.height} alt={control.title || t("The agent's browser")} draggable={false} data-testid="browser-frame" />
				) : (
					<p className="muted sandbox-empty">
						<Loader2 size={13} className="spin" aria-hidden="true" /> {t("Connecting…")}
					</p>
				)}
				<textarea
					ref={field}
					className="browser-keys"
					aria-label={t("The page's keyboard. Ctrl+Alt+Enter hands the browser back.")}
					autoCapitalize="off"
					autoComplete="off"
					autoCorrect="off"
					spellCheck={false}
					data-testid="browser-keys"
					onKeyDown={(e) => {
						e.stopPropagation();
						if (isHandBack(e.nativeEvent)) {
							e.preventDefault();
							return handBack();
						}
						const input = keyInput("down", e.nativeEvent);
						if (input === undefined || composing.current) return;
						e.preventDefault();
						send(input);
					}}
					onKeyUp={(e) => {
						const input = keyInput("up", e.nativeEvent);
						if (input !== undefined && !composing.current) send(input);
					}}
					onCompositionStart={() => {
						composing.current = true;
					}}
					onCompositionEnd={() => {
						composing.current = false;
						typed();
					}}
					onInput={typed}
					onPaste={(e) => {
						e.preventDefault();
						for (const input of textInputs(e.clipboardData.getData("text/plain"))) send(input);
					}}
				/>
				{control.menu !== undefined && (
					<SelectMenu
						menu={control.menu}
						choose={(values) => {
							send({ type: "choose", values });
							answered();
						}}
					/>
				)}
				{control.dialog !== undefined && (
					<DialogBox
						dialog={control.dialog}
						answer={(accept, text) => {
							send({ type: "dialog", accept, ...(text === undefined ? {} : { text }) });
							answered();
						}}
					/>
				)}
				{control.phase === "lost" && (
					<span className="browser-closed" role="status">
						<Loader2 size={12} className="spin" aria-hidden="true" /> {t("Reconnecting…")}
					</span>
				)}
			</div>
			{notice !== undefined && (
				<p className="browser-step" role="status" data-testid="browser-notice">
					{notice}
				</p>
			)}
		</>
	);
}

function Bar({ control, send }: { control: Control; send(input: Record<string, unknown>): void }) {
	const { t } = useI18n();
	const [address, setAddress] = useState<string>();
	const go = (event: FormEvent) => {
		event.preventDefault();
		const text = (address ?? "").trim();
		if (text === "") return;
		send({ type: "nav", action: "goto", url: /^https?:\/\//i.test(text) ? text : `https://${text}` });
		setAddress(undefined);
	};
	const tabs = control.tabs ?? 1;
	return (
		<form className="browser-address" onSubmit={go}>
			<button type="button" className="ghost small" aria-label={t("Back")} onClick={() => send({ type: "nav", action: "back" })}>
				<ArrowLeft size={13} aria-hidden="true" />
			</button>
			<button type="button" className="ghost small" aria-label={t("Forward")} onClick={() => send({ type: "nav", action: "forward" })}>
				<ArrowRight size={13} aria-hidden="true" />
			</button>
			<button type="button" className="ghost small" aria-label={t("Reload")} onClick={() => send({ type: "nav", action: "reload" })}>
				<RotateCw size={13} aria-hidden="true" />
			</button>
			<input
				aria-label={t("Web address")}
				value={address ?? control.url ?? ""}
				onFocus={(e) => e.target.select()}
				onChange={(e) => setAddress(e.target.value)}
				onBlur={() => setAddress(undefined)}
				spellCheck={false}
				autoComplete="off"
				data-testid="browser-address"
			/>
			{tabs > 1 && (
				<select aria-label={t("Tabs")} value="" onChange={(e) => send({ type: "tab", action: "select", index: Number(e.target.value) })}>
					<option value="" disabled>
						{t("{count} tabs", { count: tabs })}
					</option>
					{Array.from({ length: tabs }, (_, i) => (
						<option key={i} value={i}>
							{t("Tab {number}", { number: i + 1 })}
						</option>
					))}
				</select>
			)}
			<button type="button" className="ghost small" aria-label={t("New tab")} onClick={() => send({ type: "tab", action: "new" })}>
				<Plus size={13} aria-hidden="true" />
			</button>
		</form>
	);
}

/** A page's select menu, which its browser doesn't draw, under the field it belongs to. */
function SelectMenu({ menu, choose }: { menu: Menu; choose(values: number[]): void }) {
	const { t } = useI18n();
	const list = useRef<HTMLSelectElement>(null);
	useEffect(() => list.current?.focus(), []);
	const picked = () => Array.from(list.current?.selectedOptions ?? [], (option) => Number(option.value));
	const place = { left: `${Math.max(0, menu.x / menu.viewport.width) * 100}%`, top: `${Math.min(0.7, (menu.y + menu.height) / menu.viewport.height) * 100}%`, minWidth: `${(menu.width / menu.viewport.width) * 100}%` };
	return (
		<div className="browser-menu" style={place} onMouseDown={(e) => e.stopPropagation()} data-testid="browser-select">
			<select
				ref={list}
				aria-label={t("Choose an option")}
				size={Math.min(8, Math.max(2, menu.options.length))}
				multiple={menu.multiple}
				defaultValue={menu.multiple ? menu.options.flatMap((o, i) => (o.selected ? [String(i)] : [])) : String(Math.max(0, menu.options.findIndex((o) => o.selected)))}
				onClick={(e) => {
					if (!menu.multiple && e.target instanceof HTMLOptionElement) choose([Number(e.target.value)]);
				}}
				onKeyDown={(e) => {
					e.stopPropagation();
					if (e.key === "Enter") choose(picked());
					if (e.key === "Escape") choose([]);
				}}
			>
				{menu.options.map((option, i) => (
					<option key={i} value={i} disabled={option.disabled}>
						{option.text}
					</option>
				))}
			</select>
			{menu.multiple && (
				<button type="button" className="primary small" onClick={() => choose(picked())}>
					{t("Choose")}
				</button>
			)}
		</div>
	);
}

/** The page's alert, confirm or prompt. */
function DialogBox({ dialog, answer }: { dialog: PageDialog; answer(accept: boolean, text?: string): void }) {
	const { t } = useI18n();
	const [text, setText] = useState(dialog.value);
	return (
		<form
			className="browser-dialog"
			role="alertdialog"
			aria-label={t("The page asks")}
			data-testid="browser-dialog"
			onMouseDown={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				e.stopPropagation();
				if (e.key === "Escape") answer(false);
			}}
			onSubmit={(e) => {
				e.preventDefault();
				answer(true, dialog.kind === "prompt" ? text : undefined);
			}}
		>
			<strong>{t("The page asks")}</strong>
			<p>{dialog.message}</p>
			{dialog.kind === "prompt" && <input autoFocus aria-label={dialog.message} value={text} onChange={(e) => setText(e.target.value)} />}
			<div>
				{dialog.kind !== "alert" && (
					<button type="button" className="ghost small" onClick={() => answer(false)}>
						{t("Cancel")}
					</button>
				)}
				<button type="submit" className="primary small" autoFocus={dialog.kind !== "prompt"}>
					{t("OK")}
				</button>
			</div>
		</form>
	);
}
