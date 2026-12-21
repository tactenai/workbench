import { Check, CircleAlert, ExternalLink, Globe, Hand, Loader2, Maximize2, Minimize2, MonitorOff, MonitorPlay, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SessionInfo } from "../../lib/agent.ts";
import { useI18n } from "../../lib/i18n.tsx";
import type { SidePlace } from "../types.ts";
import { isBrowserTool, isClosed, liveHref, liveReduce, liveStatus, openable, reconnects, simulated, stepLabel, stepOutcome, type EndReason, type SessionTool, type Step } from "./live.ts";
import { type ControlEnd, endedText } from "./control.ts";
import { ControlScreen } from "./ControlScreen.tsx";
import { useControl } from "./useControl.ts";
import "./sandbox.css";

/**
 * A conversation's 浏览器 (Browser): the agent's browser, live, for the conversation's owner. Its button shows once the
 * conversation has a browser call; the panel opens by itself when one starts, unless the person closed it in this
 * conversation. It shows beside the conversation, not over it, and only watches, until the person takes control, where their tenant's admins allow it.
 */
export function SessionBrowser({ session, tools = [], busy, send, side }: { session: SessionInfo; agent: string; tools?: SessionTool[]; busy?: boolean; send?(text: string): void; side?: SidePlace }) {
	return <BrowserView sessionId={session.sessionId} simulate={simulated(session.metadata)} tools={tools} turn={busy === true} send={send} side={side} />;
}

/**
 * The same, beside a test chat, on its simulated workspace. A test chat knows only whether a turn runs, not its tool
 * calls as they start, so while one runs it looks for a browser every few seconds.
 */
export function TestChatBrowser({ sessionId, tools, busy, send }: { sessionId: string; tools: SessionTool[]; busy: boolean; send?(text: string): void }) {
	return <BrowserView sessionId={sessionId} simulate tools={tools} busy={busy} turn={busy} send={send} />;
}

const retryAfter = 2000;
const wideKey = "browser-wide";

/** `busy` is a test chat's turn, which may browse unseen; `turn` is whether any turn runs, and `send` says something as the person. */
function BrowserView({ sessionId, simulate, tools, busy, turn, send, side }: { sessionId: string; simulate: boolean; tools: SessionTool[]; busy?: boolean; turn: boolean; send?(text: string): void; side?: SidePlace }) {
	const { t } = useI18n();
	const calls = tools.filter((tool) => isBrowserTool(tool.name));
	const running = calls.some((call) => call.state === "running");
	const finished = calls.filter((call) => call.state !== "running").length;
	// The calls that had finished when the panel last looked for a browser.
	const looked = useRef({ finished, now: finished });
	looked.current.now = finished;
	const dismissKey = `browser-closed:${sessionId}`;
	const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(dismissKey) === "1");
	const [open, setOpen] = useState(false);
	const [seen, setSeen] = useState(false);
	const [wide, setWide] = useState(() => localStorage.getItem(wideKey) === "1");
	const [live, dispatch] = useReducer(liveReduce, { status: "idle" });
	const [attempt, setAttempt] = useState(0);
	const trigger = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	// Whether a browser call runs now, or might (a test chat's turn).
	const active = running || busy === true;
	const [ended, setEnded] = useState<ControlEnd>();
	// A tool call that runs is part of a turn, whatever the session said last.
	const working = turn || tools.some((tool) => tool.state === "running");
	const now = useRef({ working, send });
	now.current = { working, send };
	const onEnd = useCallback(
		(reason: ControlEnd) => {
			setEnded(reason);
			// A running turn's call was waiting and goes on by itself; otherwise the agent hears it from the person.
			if (reason === "released" && !now.current.working) now.current.send?.(t("Done, please continue."));
		},
		[t],
	);
	const { control, picture, take, send: act, answered } = useControl(sessionId, simulate, onEnd);
	const held = control.phase !== "off";
	const release = (signout: boolean) => act({ type: "release", ...(signout ? { signout: true } : {}) });
	const handBack = () => release(false);
	// Connected while the panel is open, or while a test chat's turn runs, to find its browser. While the person holds
	// the browser its picture comes with that connection instead.
	const want = !held && (open || (busy === true && !dismissed));
	// The agent's latest request of the person, by its call.
	const last = calls[calls.length - 1];
	const asked = last !== undefined && last.state !== "failed" && /browser_ask_person$/.test(last.name) ? last.callId : undefined;
	const askedKey = `browser-asked:${sessionId}`;

	useEffect(() => {
		if (running && !dismissed) setOpen(true);
	}, [running, calls.length, dismissed]);

	// A request opens the panel, once each, even one the person closed before.
	useEffect(() => {
		if (asked === undefined || sessionStorage.getItem(askedKey) === asked) return;
		sessionStorage.setItem(askedKey, asked);
		sessionStorage.removeItem(dismissKey);
		setDismissed(false);
		setOpen(true);
	}, [asked, askedKey, dismissKey]);

	useEffect(() => {
		if (!want) return;
		dispatch({ type: "connecting" });
		looked.current.finished = looked.current.now;
		const source = new EventSource(liveHref(sessionId, simulate));
		let ended = false;
		let streamed = false;
		const finish = (reason: EndReason) => {
			if (ended) return;
			ended = true;
			source.close();
			dispatch({ type: "end", reason });
		};
		const seenIt = () => {
			streamed = true;
			setSeen(true);
			if (!sessionStorage.getItem(dismissKey)) setOpen(true);
		};
		source.addEventListener("page", (e) => {
			dispatch({ type: "page", ...JSON.parse((e as MessageEvent<string>).data) });
			seenIt();
		});
		source.addEventListener("frame", (e) => {
			dispatch({ type: "frame", ...JSON.parse((e as MessageEvent<string>).data) });
			seenIt();
		});
		for (const type of ["control", "ask", "person"] as const) {
			source.addEventListener(type, (e) => dispatch({ ...JSON.parse((e as MessageEvent<string>).data), type }));
		}
		source.addEventListener("step", (e) => dispatch({ type: "step", ...JSON.parse((e as MessageEvent<string>).data) }));
		source.addEventListener("end", (e) => finish((JSON.parse((e as MessageEvent<string>).data) as { reason: EndReason }).reason));
		// A refusal (no workspace yet, too many viewers) is looked at again below while active, a dropped connection anyway:
		// the agent may have asked the person for something and be waiting.
		source.onerror = () => finish(streamed ? "lost" : "not_open");
		return () => {
			ended = true;
			source.close();
		};
	}, [want, attempt, sessionId, simulate, dismissKey]);

	// After ten minutes connect again at once; while a browser call runs, look again until it's open.
	useEffect(() => {
		if (!want || live.status !== "ended") return;
		if (reconnects(live.reason)) {
			setAttempt((n) => n + 1);
			return;
		}
		// A quick call can start the browser and finish after this looked, so it looks once more then.
		const missed = live.reason === "not_open" && looked.current.finished !== finished;
		if (live.reason !== "lost" && !missed && (!active || (live.reason !== "not_open" && live.reason !== undefined))) return;
		const timer = setTimeout(() => setAttempt((n) => n + 1), retryAfter);
		return () => clearTimeout(timer);
	}, [want, live.status, live.reason, active, finished]);

	// A new browser call after the browser closed: connect again.
	useEffect(() => {
		if (running && live.status === "ended") setAttempt((n) => n + 1);
	}, [running, calls.length]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		// While the person holds the browser, Escape is the page's.
		if (!open || held) return;
		const close = (event: KeyboardEvent) => {
			// The panel stays beside the conversation, so Escape elsewhere, as in the composer, isn't about it.
			const at = event.target as Node | null;
			if (event.key === "Escape" && (panel.current?.contains(at) || trigger.current?.contains(at))) {
				dismiss();
				trigger.current?.focus();
			}
		};
		window.addEventListener("keydown", close);
		return () => window.removeEventListener("keydown", close);
	}); // eslint-disable-line react-hooks/exhaustive-deps

	const dismiss = () => {
		setOpen(false);
		setDismissed(true);
		sessionStorage.setItem(dismissKey, "1");
	};
	const toggle = () => {
		if (held) return;
		if (open) return dismiss();
		setDismissed(false);
		sessionStorage.removeItem(dismissKey);
		setOpen(true);
	};

	const onOpen = side?.onOpen;
	useEffect(() => {
		onOpen?.(open);
		return () => onOpen?.(false);
	}, [open, onOpen]);
	// Results was asked for in this place. While the person holds the browser it stays until they hand it back.
	const asks = side?.asked ?? 0;
	const answeredAsks = useRef(asks);
	useEffect(() => {
		if (asks === answeredAsks.current) return;
		answeredAsks.current = asks;
		if (open && !held) dismiss();
	}, [asks]); // eslint-disable-line react-hooks/exhaustive-deps

	if (calls.length === 0 && !seen) return null;
	const closed = isClosed(live);
	const page = openable(live.url);
	const mood = held ? "held" : live.ask !== undefined ? "asked" : live.status === "live" ? "live" : closed ? "closed" : "";
	const enlarge = () => {
		localStorage.setItem(wideKey, wide ? "0" : "1");
		setWide(!wide);
	};
	// Beside the conversation where there's a place for it; a test chat's sits in its own column.
	const place = (node: ReactNode) => (side === undefined ? node : side.element === null ? null : createPortal(node, side.element));
	const over = endedText(ended, t);
	const steps = [...(live.steps ?? [])].reverse();
	return (
		<div className="sandbox-files">
			<button ref={trigger} type="button" className="ghost" aria-expanded={open} onClick={toggle} data-testid="workspace-browser">
				<MonitorPlay size={15} aria-hidden="true" />
				<span className="label">{t("Browser")}</span>
				{!held && active && calls.length > 0 && <span className="browser-dot" aria-label={t("Working in the browser")} data-testid="browser-active" />}
			</button>
			{open && place(
				<div ref={panel} className={`sandbox-panel browser-panel${side === undefined ? "" : " beside"}${held ? " held" : ""}${wide ? " wide" : ""}`} role="region" aria-label={t("Browser")} data-testid="browser-panel">
					<header>
						<strong>{t("Browser")}</strong>
						<span className={`browser-state ${mood}`} role="status" data-testid="browser-status">
							{held ? (control.phase === "taking" ? t("Taking control…") : t("You're in control. The agent is waiting.")) : live.ask !== undefined ? t("Waiting for you") : liveStatus(live, t)}
						</span>
						<span className="spacer" />
						{held ? (
							<>
								<button type="button" className="ghost small" onClick={() => release(true)} disabled={control.phase !== "held"} title={t("Closes the pages and clears their sign-ins, so the agent can't use them.")} data-testid="browser-release-signout">
									{t("Hand back signed out")}
								</button>
								<button type="button" className="primary small" onClick={handBack} disabled={control.phase !== "held"} title="Ctrl+Alt+Enter" aria-keyshortcuts="Control+Alt+Enter" data-testid="browser-release">
									{t("Hand back")}
								</button>
							</>
						) : (
							<>
								{live.status === "live" && live.control === true && (
									<button
										type="button"
										className={live.ask !== undefined ? "primary small" : "ghost small"}
										onClick={() => {
											setEnded(undefined);
											take();
										}}
										data-testid="browser-take"
									>
										<Hand size={13} aria-hidden="true" /> {live.person === true ? t("Take control here") : t("Take control")}
									</button>
								)}
								{side !== undefined && (
									<button type="button" className="ghost small browser-size" aria-label={wide ? t("Make the browser smaller") : t("Make the browser larger")} title={wide ? t("Make the browser smaller") : t("Make the browser larger")} onClick={enlarge} data-testid="browser-size">
										{wide ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
									</button>
								)}
								<button type="button" className="ghost small" aria-label={t("Close")} title={t("Close")} onClick={dismiss}>
									<X size={14} aria-hidden="true" />
								</button>
							</>
						)}
					</header>
					{!held && live.ask !== undefined && (
						<p className="browser-ask" role="status" data-testid="browser-ask">
							<Hand size={13} aria-hidden="true" /> {t("The agent asks you: {reason}", { reason: live.ask })}
						</p>
					)}
					{!held && live.person === true && <p className="browser-step">{t("You're in control in another tab.")}</p>}
					{!held && over !== undefined && (
						<p className="browser-step" role="status" data-testid="browser-control-ended">
							{over}
						</p>
					)}
					{held ? (
						<>
							<p className="browser-step muted" data-testid="browser-control-hint">
								{simulate
									? t("A test chat only reads pages: nothing you do here is sent, so you can't sign in.")
									: t("What you type isn't shown to the agent. It can use what you leave signed in until the browser closes, so use an account with little access.")}
							</p>
							<ControlScreen control={control} picture={picture} send={act} answered={answered} handBack={handBack} />
						</>
					) : (
						<>
					{live.url !== undefined && (
						<div className="browser-address" title={live.url} data-testid="browser-address">
							<Globe size={13} aria-hidden="true" />
							<span>{live.url}</span>
							{(live.tabs ?? 1) > 1 && <span className="pill">{t("{count} tabs", { count: live.tabs ?? 0 })}</span>}
							{page !== undefined && (
								<a href={page} target="_blank" rel="noopener noreferrer" aria-label={t("Open in your own browser")} title={t("Open in your own browser")} data-testid="browser-open">
									<ExternalLink size={13} aria-hidden="true" />
								</a>
							)}
						</div>
					)}
					<div className={closed ? "browser-screen closed" : "browser-screen"}>
						{live.frame !== undefined ? (
							// Only a picture: it takes no clicks, keys or drags, so nothing reaches the page.
							<img src={live.frame} alt={live.title || t("The agent's browser")} draggable={false} data-testid="browser-frame" />
						) : (
							<div className="browser-blank">
								{live.status === "ended" ? <MonitorOff size={22} aria-hidden="true" /> : <Loader2 size={18} className="spin" aria-hidden="true" />}
								<span>{liveStatus(live, t)}</span>
								{closed && <span className="muted">{t("It opens again when the agent needs a web page.")}</span>}
							</div>
						)}
					</div>
					{closed && live.frame !== undefined && (
						<p className="browser-note" data-testid="browser-closed-note">
							{t("This is the last page it showed. The browser closes when it isn't used, which clears its sign-ins, and opens again when the agent needs it.")}
						</p>
					)}
					{steps.length > 0 && (
						<section className="browser-steps" aria-label={t("Latest steps")}>
							<h3>{t("Latest steps")}</h3>
							<ol>
								{steps.map((step, i) => (
									<StepLine key={steps.length - i} step={step} first={i === 0} going={i === 0 && live.status === "live"} />
								))}
							</ol>
						</section>
					)}
						</>
					)}
				</div>,
			)}
		</div>
	);
}

/** One thing the agent did, or is doing: only the newest of a live browser still runs. */
function StepLine({ step, first, going }: { step: Step; first: boolean; going: boolean }) {
	const { t } = useI18n();
	const outcome = step.state === "start" ? undefined : stepOutcome(step, t);
	return (
		<li className={`browser-step ${step.state}`} {...(first ? { "data-testid": "browser-step" } : {})}>
			{outcome !== undefined ? <CircleAlert size={13} aria-hidden="true" /> : step.state === "start" && going ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
			<span>
				{stepLabel(step, t)}
				{outcome !== undefined && ` · ${outcome}`}
			</span>
		</li>
	);
}
