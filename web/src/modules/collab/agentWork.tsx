import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CirclePause, CircleStop, Hourglass, LoaderCircle, MessageCircleQuestion, Play, Send, Unplug } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { recordRuns, stopFiring } from "../automations/api.ts";
import { addComment, getItem, type Item, resumeAgent, workItemRef } from "./api.ts";
import { type AgentWork, agentOn, agentWork, needsPerson, resumeOffer } from "./agentState.ts";
import { useNoRunner, useTeammates } from "./runners.tsx";
import { usePeople } from "./usePeople.ts";

export { type AgentWork, agentOn, needsPerson };

/**
 * Each agent-held task's state, by task ID. A list read leaves out who's working, what's asked and who stalled, so each
 * such task is read on its own, as its page does, and shares that page's cache. Only a task's own page passes `runs`, to
 * read t10-automations' runs on it too (a tenant admin gets every one, the person a teammate's notices reach gets that
 * teammate's): it says which run is going, so it can be stopped. Boards and lists read no runs.
 */
export function useAgentWork(items: Item[], { runs: withRuns = false }: { runs?: boolean } = {}): Map<string, AgentWork> {
	const noRunner = useNoRunner();
	const teammates = useTeammates();
	const paused = new Set([...teammates.values()].filter((one) => one.state === "paused").map((one) => one.account));
	const held = items.filter((item) => agentOn(item) !== undefined);
	const reads = useQueries({ queries: held.map((item) => ({ queryKey: ["item", item.id], queryFn: () => getItem(item.id), retry: false, refetchInterval: 20_000 })) });
	const runs = useQueries({
		queries: (withRuns ? held : []).map((item) => ({ queryKey: ["record-runs", item.id], queryFn: () => recordRuns(workItemRef(item.id)), retry: false, refetchInterval: 30_000 })),
	});
	const out = new Map<string, AgentWork>();
	held.forEach((item, i) => {
		const read = reads[i]?.data;
		// Until its own read answers, a task isn't called stopped: that read says whether its agent is working.
		if (read === undefined) return;
		const work = agentWork(read, runs[i]?.data, noRunner, paused);
		if (work !== undefined) out.set(item.id, work);
	});
	return out;
}

const icons = { working: LoaderCircle, queued: Hourglass, asking: MessageCircleQuestion, paused: CirclePause, no_runner: Unplug, failed: AlertTriangle, skipped: AlertTriangle, halted: CircleStop, stopped: AlertTriangle };

/** t10-automations' reason code for a failed or skipped run, in words. */
export function useReasonText() {
	const { t } = useI18n();
	return (reason: string) =>
		({
			consent_ended: t("its permission to run has ended"),
			grant_refused: t("it wasn't allowed to run"),
			not_teammate: t("it isn't a teammate any more"),
			daily_limit: t("it has used today's runs"),
			hop_limit: t("agents passed it on too often without a person"),
			no_runner: t("no runner took it"),
			time_limit: t("it ran too long"),
			missed: t("it was missed while the service was down"),
			no_answer: t("it ended without an answer"),
			no_environment: t("no environment was available"),
			runner_not_started: t("its hosted runner didn't start"),
		})[reason] ?? t("something went wrong");
}

/** The state in a sentence. */
export function useAgentWorkText() {
	const { t } = useI18n();
	const { name } = usePeople();
	const why = useReasonText();
	return (work: AgentWork) => {
		const who = name(work.agent);
		switch (work.kind) {
			case "working":
				return t("{name} is working on it", { name: who });
			case "queued":
				return t("{name}'s run is waiting to start", { name: who });
			case "asking":
				return t("{name} asked {to} and waits for the answer", { name: who, to: name(work.to ?? "") });
			case "paused":
				return t("{name} is paused, so it waits", { name: who });
			case "no_runner":
				return t("{name} has no runner connected, so it waits", { name: who });
			case "failed":
				return work.reason === undefined ? t("{name}'s run failed", { name: who }) : t("{name}'s run failed: {reason}", { name: who, reason: why(work.reason) });
			case "skipped":
				return work.reason === undefined ? t("{name}'s run was skipped", { name: who }) : t("{name}'s run was skipped: {reason}", { name: who, reason: why(work.reason) });
			case "halted":
				return work.by === undefined ? t("{name}'s run was stopped", { name: who }) : t("{by} stopped {name}'s run", { by: name(work.by), name: who });
			case "stopped":
				return t("{name} stopped without acting", { name: who });
		}
	};
}

/** A card's short form: an icon and a word or two. */
export function AgentWorkBadge({ work }: { work: AgentWork }) {
	const { t } = useI18n();
	const { name } = usePeople();
	const text = useAgentWorkText();
	const Icon = icons[work.kind];
	const short = {
		working: t("Working"),
		queued: t("Starting"),
		asking: t("Asked {name}", { name: name(work.to ?? "") }),
		paused: t("Paused"),
		no_runner: t("No runner"),
		failed: t("Run failed"),
		skipped: t("Run skipped"),
		halted: t("Stopped"),
		stopped: t("Stopped without acting"),
	}[work.kind];
	return (
		<span className={`agent-work ${needsPerson(work) ? "warn" : work.kind === "asking" ? "" : "busy"}`} title={text(work) + (work.problem ? `: ${work.problem}` : "")}>
			<Icon size={11} className={work.kind === "working" ? "spin" : undefined} aria-hidden="true" />
			{short}
		</span>
	);
}

/**
 * On a task an agent holds and isn't working on: what happened, and what a person can do. A nudge is a comment that
 * mentions the agent, which wakes it in the task's conversation and reaches its brief as a comment since it last acted.
 */
export function AgentWorkRow({ work, item }: { work: AgentWork; item: Item }) {
	const { t, ago, describe } = useI18n();
	const { toast, confirm } = useFeedback();
	const { path } = useWorkspace();
	const { name } = usePeople();
	const teammates = useTeammates();
	const client = useQueryClient();
	const text = useAgentWorkText();
	const [nudging, setNudging] = useState(false);
	const [note, setNote] = useState("");
	const nudge = useMutation({
		mutationFn: () => addComment(item.id, `@${name(work.agent)} ${note.trim()}`, [work.agent]),
		onSuccess: () => {
			setNudging(false);
			setNote("");
			toast(t("{name} is woken with your note", { name: name(work.agent) }));
			void client.invalidateQueries({ queryKey: ["comments", item.id] });
			void client.invalidateQueries({ queryKey: ["item", item.id] });
		},
		onError: (error: Error) => toast(describe(error)),
	});
	const resume = useMutation({
		mutationFn: () => resumeAgent(item.id, work.agent),
		onSuccess: () => {
			toast(t("{name} is carrying on", { name: name(work.agent) }));
			void client.invalidateQueries({ queryKey: ["item", item.id] });
			void client.invalidateQueries({ queryKey: ["record-runs", item.id] });
			void client.invalidateQueries({ queryKey: ["items", "stalled"] });
			void client.invalidateQueries({ queryKey: ["events", item.id] });
		},
		onError: (error: Error) => toast(describe(error)),
	});
	const stop = useMutation({
		mutationFn: () => stopFiring(work.run as string),
		onSuccess: () => {
			toast(t("{name}'s run is stopping", { name: name(work.agent) }));
			void client.invalidateQueries({ queryKey: ["record-runs", item.id] });
			void client.invalidateQueries({ queryKey: ["item", item.id] });
		},
		onError: (error: Error) => toast(describe(error)),
	});
	const askStop = async () => {
		const ok = await confirm({
			title: t("Stop {name}'s run?", { name: name(work.agent) }),
			body: t("It stops within 30 seconds, and can't pass the task on meanwhile. The task stays with {name} at this stage, so you can nudge it with a note or move the task on yourself.", { name: name(work.agent) }),
			action: t("Stop the run"),
			danger: true,
		});
		if (ok) stop.mutate();
	};
	const Icon = icons[work.kind];
	const teammate = teammates.get(work.agent);
	const canNudge = work.kind === "stopped" || work.kind === "halted" || work.kind === "failed" || work.kind === "skipped";
	const canStop = (work.kind === "working" || work.kind === "queued") && work.run !== undefined;
	// Resume only where a run can start; otherwise say what to do instead.
	const offer = resumeOffer(work);
	return (
		<div className={`agent-work-row${needsPerson(work) ? " warn" : ""}`} role="status">
			<Icon size={15} className={work.kind === "working" ? "spin" : undefined} aria-hidden="true" />
			<div className="agent-work-main">
				<strong>{text(work)}</strong>
				<span className="quiet">
					{work.problem !== undefined && work.problem !== "" && <>{work.problem} · </>}
					{work.kind === "stopped" && t("Its turn ends when it passes the task on, sends it back, or asks someone.")}
					{work.kind === "halted" && t("It holds the task at this stage until it's resumed, nudged or the task is moved.")}
					{offer === "used_today" && t("It has used today's runs, so a resume waits until tomorrow. Nudge it then, or move the task on yourself.")}
					{work.since !== undefined && <> {ago(Date.parse(work.since))}</>}
				</span>
				{nudging && (
					<form
						className="agent-nudge"
						onSubmit={(event) => {
							event.preventDefault();
							if (note.trim() !== "") nudge.mutate();
						}}
					>
						<label>
							{t("What should {name} do now?", { name: name(work.agent) })}
							<textarea rows={2} value={note} maxLength={2000} autoFocus onChange={(event) => setNote(event.target.value)} />
						</label>
						<div className="row-actions">
							<button type="button" className="ghost small" onClick={() => setNudging(false)}>
								{t("Cancel")}
							</button>
							<button type="submit" className="primary small" disabled={note.trim() === "" || nudge.isPending}>
								<Send size={13} aria-hidden="true" />
								{t("Wake {name}", { name: name(work.agent) })}
							</button>
						</div>
					</form>
				)}
			</div>
			{!nudging && (
				<div className="row-actions">
					{canStop && (
						<button type="button" className="ghost small agent-stop" disabled={stop.isPending} onClick={() => void askStop()}>
							<CircleStop size={13} aria-hidden="true" />
							{t("Stop the run")}
						</button>
					)}
					{offer === "resume" && (
						<button type="button" className="ghost small agent-resume" disabled={resume.isPending} onClick={() => resume.mutate()}>
							<Play size={13} aria-hidden="true" />
							{t("Resume {name}", { name: name(work.agent) })}
						</button>
					)}
					{offer === "reconnect" && teammate !== undefined && (
						<Link className="button ghost small" to={path(`teammates/${encodeURIComponent(teammate.id)}`)}>
							{t("Reconnect it")}
						</Link>
					)}
					{canNudge && (
						<button
							type="button"
							className="ghost small"
							onClick={() => {
								setNote(t("Carry on from where you stopped, and pass it on when it's done."));
								setNudging(true);
							}}
						>
							{t("Nudge {name}", { name: name(work.agent) })}
						</button>
					)}
					{teammate !== undefined && work.kind !== "working" && work.kind !== "asking" && offer !== "reconnect" && (
						<Link className="button ghost small" to={path(`teammates/${encodeURIComponent(teammate.id)}`)}>
							{work.kind === "no_runner" ? t("Connect its runner") : work.kind === "paused" ? t("Resume it") : t("See its runs")}
						</Link>
					)}
				</div>
			)}
		</div>
	);
}
