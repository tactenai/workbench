import { useQuery } from "@tanstack/react-query";
import { Archive, CircleAlert, MessageSquareDashed, MessageSquareOff, PanelRight, Trash2 } from "lucide-react";
import { signIn } from "../kit/session.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CallBar } from "../call/CallBar.tsx";
import { live, useCallOn } from "../call/CallProvider.tsx";
import { type PromptInput, type SessionInfo, sessionTitle, supports, takesFiles, titleOf } from "../lib/agent.ts";
import { rpc } from "../lib/api.ts";
import { RESULTS_BREAKPOINT, useMedia } from "../lib/layout.ts";
import { useI18n } from "../lib/i18n.tsx";
import { save } from "../lib/storage.ts";
import { Empty, useFeedback } from "../lib/ui.tsx";
import { useModules, useResultAction } from "../modules/index.tsx";
import { type Output, outputsOf } from "../results/outputs.ts";
import { ResultsPanel, type ResultsTab } from "../results/ResultsPanel.tsx";
import { useRefreshSessions, useSessions, useWorkspace } from "../shell/workspace.ts";
import { startDictation, type DictationEvents } from "../lib/dictation.ts";
import type { ComposerUploads } from "./attachments.tsx";
import { Composer } from "./Composer.tsx";
import { composerMode, sessionTools } from "./reducer.ts";
import { Transcript } from "./Transcript.tsx";
import { useConversation } from "./useConversation.ts";
import "./conversation.css";

const CLOCK_MS = 5000;
/** Wide enough for all three panes at once. Below this, results open only when asked for. */
const THREE_PANES_PX = RESULTS_BREAKPOINT;

export function ConversationPage() {
	const { sessionId = "" } = useParams();
	// A new conversation is new state: a new stream, a new reducer, a new draft.
	return <Conversation key={sessionId} sessionId={sessionId} />;
}

function Conversation({ sessionId }: { sessionId: string }) {
	const { t, describe } = useI18n();
	const { agent, agents, config, signedOut, path, tenant } = useWorkspace();
	const agentEntry = agents.find((a) => a.name === agent);
	const agentName = agentEntry?.title || (agent === "assistant" || !agent ? "Pi Assistant" : agent);
	const modules = useModules();
	const resultAction = useResultAction();
	const open = useSessions();
	const archivedList = useSessions(true);
	const refresh = useRefreshSessions();
	const listed = open.data?.find((item) => item.sessionId === sessionId) ?? archivedList.data?.find((item) => item.sessionId === sessionId);
	// The lists hold only recent pages, so an older conversation is read on its own.
	const single = useQuery({
		queryKey: ["sessions", tenant, "one", agent, sessionId],
		queryFn: () => rpc<SessionInfo>(agent, "session.get", {}, sessionId),
		enabled: listed === undefined && open.isSuccess && archivedList.isSuccess,
		retry: false,
	});
	const session = listed ?? single.data;
	const archived = session?.archived === true;

	const call = useCallOn(sessionId);
	const inCall = live(call.phase);
	const voice = { inCall, speaking: call.phase === "thinking" || call.phase === "speaking" };
	const { state, send, stopAndSend, retry, stop, resume, loadEarlier, details, discard, hear } = useConversation(agent, sessionId, archived, voice);
	// What the caller said joins the transcript at once, ahead of what the agent does about it, until the read brings the message.
	useEffect(() => {
		for (const item of call.heard) hear(item.id, item.text);
	}, [call.heard, hear]);
	// The room's reply stands in until the message itself is read, which is when an assistant line appears beyond these.
	const assistants = state.lines.filter((line) => line.role === "assistant").length;
	const replyBase = useRef({ id: 0, assistants });
	if (replyBase.current.id !== call.reply.id) replyBase.current = { id: call.reply.id, assistants };
	const spoken = assistants > replyBase.current.assistants ? "" : call.reply.text;
	const [now, setNow] = useState(Date.now);
	const resultsTrigger = useRef<HTMLButtonElement>(null);
	const [resultsChoice, setResultsOpen] = useState<boolean>();
	// A tool in the header, such as the live browser, may take the side instead of Results.
	const [side, setSide] = useState<HTMLElement | null>(null);
	const [sideTaken, setSideTaken] = useState(false);
	const [asked, setAsked] = useState(0);
	const wide = useMedia(`(min-width: ${THREE_PANES_PX}px)`);
	const [tab, setTab] = useState<ResultsTab>("outputs");
	const [selected, setSelected] = useState<Output>();
	const [taskText, setTaskText] = useState<string>();

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
		return () => clearInterval(timer);
	}, []);
	useEffect(() => {
		if (state.settled > 0) refresh();
	}, [state.settled]); // eslint-disable-line react-hooks/exhaustive-deps
	// Opening it marks it seen, so Home stops listing it as finished.
	useEffect(() => save(`seen:${sessionId}`, String(Date.now())), [sessionId, state.settled]);

	const info = useQuery({ queryKey: ["session", sessionId, state.settled], queryFn: details, enabled: state.status === "open", retry: false });
	// Tools in the header read again when a tool call finishes, such as a file the agent just wrote.
	const finishedTools = useMemo(() => state.lines.filter((line) => line.role === "tool" && line.state !== "running").length, [state.lines]);
	const tools = useMemo(() => sessionTools(state.lines), [state.lines]);
	const outputs = useMemo(() => state.lines.flatMap((line) => (line.role === "assistant" ? outputsOf(line.key, line.text) : [])), [state.lines]);
	const mode = signedOut ? "signed-out" : composerMode(state, now);
	const stalled = state.pending.find((item) => item.state === "sending");
	const title = sessionTitle(session) ?? t("New conversation");
	const navigate = useNavigate();
	// Where attached files go: the module holding conversations' workspaces, on a session that reports `files`.
	const uploader = modules.find((m) => m.uploads !== undefined)?.uploads;
	const composerUploads = useMemo<ComposerUploads | undefined>(
		() =>
			uploader === undefined || session === undefined || !takesFiles(session)
				? undefined
				: { upload: (file, onProgress, signal) => uploader.upload(session, file, onProgress, signal), remove: (id) => uploader.remove(session, id) },
		[uploader, session],
	);
	const fileHref = useMemo(() => (uploader?.href === undefined || session === undefined ? undefined : (path: string) => uploader.href?.(session, path)), [uploader, session]);
	// What a module's tool sends for the person, as if they had typed it.
	const say = (text: string) => void send([{ type: "text", text }], text, 0, state.busy).then(refresh);
	const { confirm, toast } = useFeedback();
	// An untitled conversation, as another client may leave one, is named from the person's first message once it's read.
	const named = useRef(false);
	const firstAsked = state.earlier === undefined ? state.lines.find((line) => line.role === "user") : undefined;
	useEffect(() => {
		if (named.current || session === undefined || archived || sessionTitle(session) !== undefined || firstAsked === undefined || firstAsked.role !== "user") return;
		const text = firstAsked.text.trim() === "" ? (firstAsked.files?.length ?? 0) > 0 ? titleOf(firstAsked.files?.[0]?.name ?? "") : (firstAsked.images ?? 0) > 0 ? t("Picture") : "" : titleOf(firstAsked.text);
		if (text === "") return;
		named.current = true;
		void rpc(agent, "session.update", { title: text }, sessionId).then(refresh, () => undefined);
	}, [session, archived, firstAsked, agent, sessionId, refresh, t]);
	// Nothing was ever sent here: say so, so an empty page doesn't look broken, and offer to delete it.
	const nothingYet = session?.empty === true && state.lines.length === 0 && state.pending.length === 0 && !inCall;
	const deleteEmpty = async () => {
		const yes = await confirm({ title: t("Delete this conversation?"), body: t("It can't be opened again."), action: t("Delete"), danger: true });
		if (!yes) return;
		await rpc(agent, "session.close", {}, sessionId).then(
			() => {
				refresh();
				navigate(path());
			},
			(error: Error) => toast(describe(error)),
		);
	};
	const resultCount = outputs.length + state.tasks.length;
	// An empty pane only takes room from the reply, so it waits until there's something in it.
	const resultsOpen = !sideTaken && (resultsChoice ?? (resultCount > 0 && wide));
	const showResults = () => {
		setResultsOpen(true);
		if (sideTaken) setAsked(asked + 1);
	};
	const sendResult = resultAction === undefined ? {} : { resultAction: { label: resultAction.label, icon: resultAction.icon, run: setTaskText } };

	if (state.status === "detached" || session?.detached === true) {
		const Kept = modules.find((module) => module.DetachedSession !== undefined)?.DetachedSession;
		if (Kept !== undefined) return <Kept agent={agent} sessionId={sessionId} />;
	}
	if (state.status === "gone" || state.status === "detached") {
		return (
			<div className="page">
				<Empty icon={MessageSquareOff} title={t("This conversation is gone.")}>
					<Link className="button primary" to={path()}>
						{t("New conversation")}
					</Link>
				</Empty>
			</div>
		);
	}

	return (
		<div className="conversation">
			<div className="conversation-main">
				<header className="conversation-head">
					<h1>{title}</h1>
					{session !== undefined && modules.map(({ id, SessionChip }) => SessionChip !== undefined && <SessionChip key={id} session={session} />)}
					<span className="spacer" />
					{session !== undefined && !archived && modules.map(({ id, SessionTools }) => SessionTools !== undefined && <SessionTools key={`${id}-tools`} session={session} agent={agent} finishedTools={finishedTools} tools={tools} busy={state.busy} send={say} side={{ element: side, asked, onOpen: setSideTaken }} />)}
					<button ref={resultsTrigger} type="button" className="ghost" onClick={() => (resultsOpen ? setResultsOpen(false) : showResults())} aria-label={t("Results")} aria-expanded={resultsOpen}>
						<PanelRight size={15} aria-hidden="true" />
						<span className="label">{t("Results")}</span>
						{resultCount > 0 && <span className="badge">{resultCount}</span>}
					</button>
				</header>
				{call.phase !== "off" && <CallBar phase={call.phase} muted={call.muted} quiet={call.quiet} onToggleMute={call.toggleMute} onEnd={call.end} />}
				{(info.data?.parked ?? 0) > 0 && (
					<div className="banner">
						<CircleAlert size={15} aria-hidden="true" />
						{t("No reply yet. It may be stalled.")}{" "}
						<button type="button" className="link" onClick={() => void resume()}>
							{t("Resume stalled work")}
						</button>
					</div>
				)}
				<Transcript
					agent={agent}
					sessionId={sessionId}
					state={state}
					agentName={agentName}
					spoken={spoken}
					interim={call.interim}
					onOpenOutput={(output) => {
						setSelected(output);
						setTab("outputs");
						showResults();
					}}
					{...sendResult}
					onRegenerate={() => {
						const lastUser = [...state.lines].reverse().find((l) => l.role === "user");
						if (lastUser && !state.busy) {
							void send([{ type: "text", text: lastUser.text }], lastUser.text, 0, false).then(refresh);
						}
					}}
					onRetry={(pending) => void retry(pending)}
					onDiscard={discard}
					onLoadEarlier={() => void loadEarlier()}
					{...(fileHref === undefined ? {} : { fileHref })}
				/>
				{nothingYet && (
					<div className="conversation-empty" role="status">
						<MessageSquareDashed size={18} aria-hidden="true" />
						<span>{t("Nothing has been said here yet.")}</span>
						<button type="button" className="ghost small" onClick={() => void deleteEmpty()}>
							<Trash2 size={13} aria-hidden="true" />
							{t("Delete this conversation")}
						</button>
					</div>
				)}
				{archived ? (
					<div className="banner">
						<Archive size={15} aria-hidden="true" />
						{t("This conversation is archived.")}{" "}
						<button
							type="button"
							className="link"
							onClick={() => void rpc(agent, "session.update", { archived: false }, sessionId).then(() => refresh())}
						>
							{t("Restore")}
						</button>
					</div>
				) : (
					<Composer
						draftKey={sessionId}
						mode={mode}
						inCall={inCall}
						canAddToRun={supports(session, "steer")}
						images={supports(session, "images")}
						{...(composerUploads === undefined ? {} : { uploads: composerUploads })}
						placeholder={!state.busy ? t("Ask the assistant") : supports(session, "steer") ? t("Add to this run…") : t("Wait for this run to finish")}
						autoFocus
						onSend={(input, text, images) => void send(input, text, images, state.busy).then(refresh)}
						onStop={() => void stop()}
						{...(supports(session, "interrupt") ? { onStopAndSend: (input: PromptInput, text: string, images: number) => void stopAndSend(input, text, images) } : {})}
						{...(stalled === undefined ? {} : { onRetry: () => void retry(stalled) })}
						{...(config.voice && supports(session, "voice") ? { onVoice: () => void call.start(), voiceLabel: t("Switch to voice") } : {})}
						onSignIn={() => signIn(path(`c/${sessionId}`), "ended")}
						{...(config.voice_messages ? { onDictate: (events: DictationEvents) => startDictation(agent, sessionId, "", events) } : {})}
					/>
				)}
			</div>
			<div ref={setSide} className="conversation-side" />
			{resultsOpen && (
				<ResultsPanel
					state={state}
					outputs={outputs}
					{...(selected === undefined ? {} : { selected })}
					tab={tab}
					{...(info.data === undefined ? {} : { details: info.data })}
					onTab={setTab}
					onSelect={setSelected}
					onClose={() => { setResultsOpen(false); requestAnimationFrame(() => resultsTrigger.current?.focus()); }}
					{...sendResult}
					onStopTasks={() => void stop(true)}
				/>
			)}
			{taskText !== undefined && resultAction !== undefined && <resultAction.Dialog text={taskText} onClose={() => setTaskText(undefined)} />}
		</div>
	);
}
