import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Radar } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { Empty, Skeleton, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { addTrigger, dismissSignal, listSignalHooks, listSignalKinds, listTriggers, type Signal, settleSignals, startSignal, waitingSignals, type WorkGroup } from "./api.ts";
import { findingGroups, reasonText, signalActor, signalTitle } from "./signals.ts";
import { usePeople } from "./usePeople.ts";

/** A work group's findings that wait, shared by the tab and its count. */
export function useFindings(list: string, enabled: boolean) {
	return useQuery({ queryKey: ["signals", list], queryFn: () => waitingSignals(list), enabled, retry: false, refetchInterval: 60_000 });
}

/**
 * Findings: the signals that wait on the work group, by kind. One waits because its rule asks an owner first, reached its
 * daily limit, or would have been the fourth task in a row agents' findings started; or because no rule matches it.
 * Everyone on the work group reads them, and its owners start or dismiss them, one at a time or a kind at once.
 */
export function FindingsView({ list, isOwner }: { list: WorkGroup; isOwner: boolean }) {
	const { t, describe, dateTime } = useI18n();
	const { path } = useWorkspace();
	const { toast } = useFeedback();
	const { name } = usePeople();
	const client = useQueryClient();
	const findings = useFindings(list.id, true);
	const kinds = useQuery({ queryKey: ["signal-kinds", list.id], queryFn: () => listSignalKinds(list.id), retry: false });
	const hooks = useQuery({ queryKey: ["signal-hooks", list.id], queryFn: () => listSignalHooks(list.id), enabled: isOwner, retry: false });
	const triggers = useQuery({ queryKey: ["triggers", list.id], queryFn: () => listTriggers(list.id), retry: false });
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["signals"] });
		void client.invalidateQueries({ queryKey: ["triggers", list.id] });
		void client.invalidateQueries({ queryKey: ["items"] });
	};
	const start = useMutation({ mutationFn: (signal: Signal) => startSignal(list.id, signal.id, signal.trigger_id === undefined || signal.trigger_id === "" ? { title: signal.summary } : {}), onSuccess: refresh });
	const always = useMutation({ mutationFn: (signal: Signal) => addTrigger(list.id, { from_signal: signal.id }), onSuccess: refresh });
	const dismiss = useMutation({ mutationFn: (signal: Signal) => dismissSignal(list.id, signal.id), onSuccess: refresh });
	const settle = useMutation({
		mutationFn: ({ kind, action }: { kind: string; action: "start" | "dismiss" }) => settleSignals(list.id, kind, action),
		onSuccess: (out, { action }) => {
			refresh();
			if (action === "start" && out.left > 0) toast(t("Started {started}. {left} still wait: past a rule's daily limit, or with no rule to start them by.", { started: out.started, left: out.left }));
		},
	});
	const busy = start.isPending || always.isPending || dismiss.isPending || settle.isPending;
	const failure = start.error ?? always.error ?? dismiss.error ?? settle.error ?? findings.error;
	const groups = findingGroups(findings.data ?? []);
	const triggerName = (id: string | undefined) => (triggers.data?.triggers ?? []).find((trigger) => trigger.id === id)?.name;
	const who = (signal: Signal) => (signal.source === "report" ? name(signal.source_id) : (signalActor(signal.source_id, t) ?? signalTitle(signal, kinds.data ?? [], hooks.data ?? [])));
	return (
		<section aria-label={t("Findings")} className="findings">
			<p className="quiet">{t("What teammates found and what arrived from outside that hasn't become a task. An owner starts a task from one, or dismisses it.")}</p>
			{findings.isPending && <Skeleton />}
			{findings.isSuccess && groups.length === 0 && <Empty icon={Radar} title={t("Nothing waits here.")} />}
			{groups.map((group) => (
				<div key={group.kind} className="finding-group" data-testid="finding-group">
					<div className="code-host-hook-head">
						<h2>
							{signalTitle(group.signals[0] as Signal, kinds.data ?? [], hooks.data ?? [])} <span className="quiet">{group.count}</span>
						</h2>
						<span className="spacer" />
						{isOwner && group.signals.length > 1 && (
							<>
								{group.signals.some((signal) => signal.trigger_id !== undefined && signal.trigger_id !== "") && (
									<button type="button" className="ghost small" disabled={busy} onClick={() => settle.mutate({ kind: group.kind, action: "start" })}>
										{t("Start all")}
									</button>
								)}
								<button type="button" className="ghost small" disabled={busy} onClick={() => settle.mutate({ kind: group.kind, action: "dismiss" })}>
									{t("Dismiss all")}
								</button>
							</>
						)}
					</div>
					<ul className="rows">
						{group.signals.map((signal) => (
							<li key={signal.id} className="row finding" data-testid="finding">
								<div className="row-main">
									<span>
										{signal.summary === "" ? signalTitle(signal, kinds.data ?? [], hooks.data ?? []) : signal.summary}
										{signal.count > 1 && <span className="pill">{t("{n} times", { n: signal.count })}</span>}
									</span>
									<span className="plain quiet small">
										{[
											reasonText(signal.reason, signal.state, t) + (triggerName(signal.trigger_id) === undefined ? "" : ` (${triggerName(signal.trigger_id)})`),
											t("from {name}", { name: who(signal) }),
											dateTime(signal.latest_at),
										].join(" · ")}
										{signal.cause_item !== undefined && signal.cause_item !== "" && (
											<>
												{" · "}
												<Link to={path(`tasks/${signal.cause_item}`)}>{t("The task it came from")}</Link>
											</>
										)}
									</span>
								</div>
								{isOwner && (
									<span className="finding-actions">
										<button type="button" className="ghost small" disabled={busy} onClick={() => start.mutate(signal)}>
											{t("Start a task")}
										</button>
										{signal.state === "unhandled" && (
											<button type="button" className="ghost small" disabled={busy} title={t("Adds a rule for this kind and starts this one by it")} onClick={() => always.mutate(signal)}>
												{t("Always start a task for this kind")}
											</button>
										)}
										<button type="button" className="ghost small" disabled={busy} onClick={() => dismiss.mutate(signal)}>
											{t("Dismiss")}
										</button>
									</span>
								)}
							</li>
						))}
					</ul>
				</div>
			))}
			{failure !== null && (
				<p className="inline-error" role="alert">
					{describe(failure as Error)}
				</p>
			)}
		</section>
	);
}
