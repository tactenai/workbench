import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Radar } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { getItem, type Item, itemSignals, splitSignal } from "./api.ts";
import { originText, signalActor } from "./signals.ts";
import { usePeople } from "./usePeople.ts";

/**
 * Where a task came from, under its title, when a signal started it: who or what found it, and the task they were working
 * on, as a link, for a reader who can read that task.
 */
export function TaskOrigin({ item }: { item: Item }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const { name } = usePeople();
	const origin = item.origin;
	const cause = useQuery({ queryKey: ["item", origin?.cause_item ?? ""], queryFn: () => getItem(origin?.cause_item ?? ""), enabled: origin?.cause_item !== undefined && origin.cause_item !== "", retry: false });
	if (origin === undefined) return null;
	const who = (id: string) => signalActor(id, t) ?? name(id);
	return (
		<p className="task-origin quiet" data-testid="task-origin">
			<Radar size={14} aria-hidden="true" />
			<span>{originText(origin, who, undefined, t)}</span>
			{origin.cause_item !== undefined && origin.cause_item !== "" && (
				<>
					{" · "}
					<Link to={path(`tasks/${origin.cause_item}`)}>{cause.data?.title ?? t("The task it came from")}</Link>
				</>
			)}
		</p>
	);
}

/**
 * The signals that joined this task because they're about the same thing: each one's summary, as data, and for an owner,
 * a way to make one its own task when it turns out to be something else.
 */
export function TaskJoined({ item, canSplit }: { item: Item; canSplit: boolean }) {
	const { t, describe, dateTime } = useI18n();
	const { name } = usePeople();
	const client = useQueryClient();
	const signals = useQuery({ queryKey: ["item-signals", item.id], queryFn: () => itemSignals(item.id), enabled: (item.work_group_id ?? "") !== "", retry: false });
	const split = useMutation({
		mutationFn: (signal: string) => splitSignal(item.id, signal),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["item-signals", item.id] });
			void client.invalidateQueries({ queryKey: ["items"] });
			void client.invalidateQueries({ queryKey: ["signals"] });
		},
	});
	const joined = (signals.data ?? []).filter((signal) => signal.state === "joined");
	if (joined.length === 0) return null;
	return (
		<section className="task-joined" aria-label={t("Also reported")}>
			<h2>
				{t("Also reported")} <span className="quiet">{joined.length}</span>
			</h2>
			<p className="quiet small">{t("These arrived while this task was open and are about the same thing, so they joined it.")}</p>
			<ul className="rows">
				{joined.map((signal) => (
					<li key={signal.id} className="row" data-testid="joined-signal">
						<div className="row-main">
							<span>{signal.summary === "" ? signal.kind : signal.summary}</span>
							<span className="plain quiet small">
								{t("from {name}", { name: signal.source === "report" ? name(signal.source_id) : (signalActor(signal.source_id, t) ?? signal.source_id) })} · {dateTime(signal.created_at)}
							</span>
						</div>
						{canSplit && (
							<button type="button" className="ghost small" disabled={split.isPending} onClick={() => split.mutate(signal.id)}>
								{t("Make this its own task")}
							</button>
						)}
					</li>
				))}
			</ul>
			{split.isError && (
				<p className="inline-error" role="alert">
					{describe(split.error)}
				</p>
			)}
		</section>
	);
}
