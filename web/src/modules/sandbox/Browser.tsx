import { Globe, Loader2, MonitorPlay, X } from "lucide-react";
import { useEffect, useReducer, useRef, useState } from "react";
import type { SessionInfo } from "../../lib/agent.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { isBrowserTool, liveHref, liveReduce, liveStatus, reconnects, simulated, stepLabel, stepOutcome, type EndReason, type SessionTool } from "./live.ts";
import "./sandbox.css";

/**
 * A conversation's 浏览器 (Browser): the agent's browser, live, for the conversation's owner. Its button shows once the
 * conversation has a browser call; the panel opens by itself when one starts, unless the person closed it in this
 * conversation. It only watches: nothing in it reaches the page.
 */
export function SessionBrowser({ session, tools = [] }: { session: SessionInfo; agent: string; tools?: SessionTool[] }) {
	return <BrowserView sessionId={session.sessionId} simulate={simulated(session.metadata)} tools={tools} />;
}

/**
 * The same, beside a test chat, on its simulated workspace. A test chat knows only whether a turn runs, not its tool
 * calls as they start, so while one runs it looks for a browser every few seconds.
 */
export function TestChatBrowser({ sessionId, tools, busy }: { sessionId: string; tools: SessionTool[]; busy: boolean }) {
	return <BrowserView sessionId={sessionId} simulate tools={tools} busy={busy} />;
}

const retryAfter = 2000;

function BrowserView({ sessionId, simulate, tools, busy }: { sessionId: string; simulate: boolean; tools: SessionTool[]; busy?: boolean }) {
	const { t } = useI18n();
	const calls = tools.filter((tool) => isBrowserTool(tool.name));
	const running = calls.some((call) => call.state === "running");
	const dismissKey = `browser-closed:${sessionId}`;
	const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(dismissKey) === "1");
	const [open, setOpen] = useState(false);
	const [seen, setSeen] = useState(false);
	const [live, dispatch] = useReducer(liveReduce, { status: "idle" });
	const [attempt, setAttempt] = useState(0);
	const trigger = useRef<HTMLButtonElement>(null);
	// Whether a browser call runs now, or might (a test chat's turn).
	const active = running || busy === true;
	// Connected while the panel is open, or while a test chat's turn runs, to find its browser.
	const want = open || (busy === true && !dismissed);

	useEffect(() => {
		if (running && !dismissed) setOpen(true);
	}, [running, calls.length, dismissed]);

	useEffect(() => {
		if (!want) return;
		dispatch({ type: "connecting" });
		const source = new EventSource(liveHref(sessionId, simulate));
		let ended = false;
		const finish = (reason: EndReason) => {
			if (ended) return;
			ended = true;
			source.close();
			dispatch({ type: "end", reason });
		};
		const seenIt = () => {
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
		source.addEventListener("step", (e) => dispatch({ type: "step", ...JSON.parse((e as MessageEvent<string>).data) }));
		source.addEventListener("end", (e) => finish((JSON.parse((e as MessageEvent<string>).data) as { reason: EndReason }).reason));
		// A refusal (no workspace yet, too many viewers) or a dropped connection: looked at again below while active.
		source.onerror = () => finish("not_open");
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
		if (!active || (live.reason !== "not_open" && live.reason !== undefined)) return;
		const timer = setTimeout(() => setAttempt((n) => n + 1), retryAfter);
		return () => clearTimeout(timer);
	}, [want, live.status, live.reason, active]);

	// A new browser call after the browser closed: connect again.
	useEffect(() => {
		if (running && live.status === "ended") setAttempt((n) => n + 1);
	}, [running, calls.length]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		if (!open) return;
		const close = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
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
		if (open) return dismiss();
		setDismissed(false);
		sessionStorage.removeItem(dismissKey);
		setOpen(true);
	};

	if (calls.length === 0 && !seen) return null;
	const closed = live.status === "ended" && (live.reason === "closed" || live.reason === "stopped");
	const outcome = live.step && live.step.state !== "start" ? stepOutcome(live.step, t) : undefined;
	return (
		<div className="sandbox-files">
			<button ref={trigger} type="button" className="ghost" aria-expanded={open} onClick={toggle} data-testid="workspace-browser">
				<MonitorPlay size={15} aria-hidden="true" />
				<span className="label">{t("Browser")}</span>
				{active && calls.length > 0 && <span className="browser-dot" aria-label={t("Working in the browser")} data-testid="browser-active" />}
			</button>
			{open && (
				<div className="sandbox-panel browser-panel" role="dialog" aria-label={t("Browser")} data-testid="browser-panel">
					<header>
						<strong>{t("Browser")}</strong>
						<span className="muted" role="status" data-testid="browser-status">
							{liveStatus(live, t)}
						</span>
						<span className="spacer" />
						<button type="button" className="ghost small" aria-label={t("Close")} onClick={dismiss}>
							<X size={14} aria-hidden="true" />
						</button>
					</header>
					{live.url !== undefined && (
						<div className="browser-address" title={live.url} data-testid="browser-address">
							<Globe size={13} aria-hidden="true" />
							<span>{live.url}</span>
							{(live.tabs ?? 1) > 1 && <span className="pill">{t("{count} tabs", { count: live.tabs ?? 0 })}</span>}
						</div>
					)}
					<div className={closed ? "browser-screen closed" : "browser-screen"}>
						{live.frame !== undefined ? (
							// Only a picture: it takes no clicks, keys or drags, so nothing reaches the page.
							<img src={live.frame} alt={live.title || t("The agent's browser")} draggable={false} data-testid="browser-frame" />
						) : (
							<p className="muted sandbox-empty">
								{live.status === "connecting" && <Loader2 size={13} className="spin" aria-hidden="true" />} {liveStatus(live, t)}
							</p>
						)}
						{closed && live.frame !== undefined && <span className="browser-closed">{t("Closed")}</span>}
					</div>
					{live.step !== undefined && (
						<p className={`browser-step ${live.step.state}`} data-testid="browser-step">
							{live.step.state === "start" && <Loader2 size={12} className="spin" aria-hidden="true" />} {stepLabel(live.step, t)}
							{outcome !== undefined && <span> · {outcome}</span>}
						</p>
					)}
				</div>
			)}
		</div>
	);
}
