import { useQueries, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Clock, MessageCircleQuestion, Radar, Route, UserCheck, UserX } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { usePaged } from "../../lib/paged.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { agentOn } from "./agentState.ts";
import { dueDay, getItem, type Item, itemsPage, listItems, listOffers, myWaitingSignals, today, workGroupsPage } from "./api.ts";
import { OfferRow, WaitingRow } from "./offers.tsx";
import { findingCount } from "./signals.ts";
import { StageChip } from "./team.tsx";
import { usePeople } from "./usePeople.ts";

export function HomeRows() {
	const { t, day } = useI18n();
	const { path, me } = useWorkspace();
	const { name } = usePeople();
	const inbox = useQuery({ queryKey: ["offers", "inbox"], queryFn: () => listOffers("inbox") });
	const sent = useQuery({ queryKey: ["offers", "sent"], queryFn: () => listOffers("sent") });
	const owned = usePaged(["items", "owned"], (cursor) => itemsPage("view=owned", cursor));
	// Tasks with a question that waits on this person's answer.
	const asked = useQuery({ queryKey: ["items", "asked"], queryFn: () => listItems("view=asked") });
	// Tasks whose agent teammate's run ended with it still holding them, where collab's mark names this person: the
	// workflow's lead or who sent it, or who stopped the run. A list row doesn't carry the mark, so each task is read once
	// more, sharing its page's cache, to say how the run ended.
	const stalled = useQuery({ queryKey: ["items", "stalled"], queryFn: () => listItems("view=stalled") });
	const stalledItems = Array.isArray(stalled.data) ? stalled.data : [];
	const stalledReads = useQueries({ queries: stalledItems.map((item) => ({ queryKey: ["item", item.id], queryFn: () => getItem(item.id), retry: false })) });
	// Findings that wait on the work groups this person answers for: one row a work group, however many wait.
	const findings = useQuery({ queryKey: ["signals", "waiting"], queryFn: myWaitingSignals, retry: false });
	const waitingOn = [...new Set((Array.isArray(findings.data) ? findings.data : []).map((signal) => signal.work_group_id))];
	const groups = useQuery({ queryKey: ["work-groups", "names"], queryFn: () => workGroupsPage(""), enabled: waitingOn.length > 0, staleTime: 60_000 });
	const pending = (Array.isArray(inbox.data) ? inbox.data : []).filter((offer) => offer.state === "pending");
	// Tasks that reached a workflow stage this person holds: their turn, which says more than who assigned it.
	const turns = (Array.isArray(owned.data) ? owned.data : []).filter((item) => item.stage !== undefined && item.stage !== "" && (item.status === "todo" || item.status === "doing"));
	const turnIds = new Set(turns.map((item) => item.id));
	const assigned = (Array.isArray(inbox.data) ? inbox.data : []).filter((offer) => offer.state === "assigned" && offer.to_user_id === me.user_id && !turnIds.has(offer.item_id));
	const declined = (Array.isArray(sent.data) ? sent.data : []).filter((offer) => offer.state === "declined");
	const due = (Array.isArray(owned.data) ? owned.data : []).filter((item) => item.due_at !== null && dueDay(item.due_at) <= today() && (item.status === "todo" || item.status === "doing"));
	return (
		<>
			{[inbox, sent, owned].some((query) => query.isPending) && <li className="row" role="status">{t("Loading…")}</li>}
			{[inbox, sent, owned].some((query) => query.isError) && <li className="row" role="alert">
				{t("Couldn't load this. Try again.")} <button type="button" className="link" onClick={() => { void inbox.refetch(); void sent.refetch(); void owned.refetch(); }}>{t("Retry")}</button>
			</li>}
			{(Array.isArray(asked.data) ? asked.data : []).map((item) => (
				<li key={`asked-${item.id}`} className="row">
					<span className="row-icon accent">
						<MessageCircleQuestion size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{t("A question on {title} waits on your answer", { title: item.title })}</Link>
					</div>
				</li>
			))}
			{waitingOn.map((group) => {
				const count = findingCount((findings.data ?? []).filter((signal) => signal.work_group_id === group));
				const name = groups.data?.items.find((each) => each.id === group)?.name ?? t("a work group");
				return (
					<li key={`findings-${group}`} className="row" data-testid="home-findings">
						<span className="row-icon accent">
							<Radar size={16} aria-hidden="true" />
						</span>
						<div className="row-main">
							<Link to={path(`work-groups/${group}?view=findings`)}>{count === 1 ? t("1 finding waits for you on {name}", { name }) : t("{n} findings wait for you on {name}", { n: count, name })}</Link>
						</div>
					</li>
				);
			})}
			{stalledItems.map((item, i) => (
				<li key={`stalled-${item.id}`} className="row" data-testid="home-stalled">
					<span className="row-icon warn">
						<AlertTriangle size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{stalledLine(stalledReads[i]?.data ?? item, t, name)}</Link>
					</div>
				</li>
			))}
			{pending.map((offer) => (
				<OfferRow key={offer.id} offer={offer} />
			))}
			{turns.map((item) => (
				<li key={`turn-${item.id}`} className="row">
					<span className="row-icon accent">
						<Route size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{t("Your turn on {title}", { title: item.title })}</Link>
					</div>
					<StageChip item={item} withList />
				</li>
			))}
			{assigned.map((offer) => (
				<li key={offer.id} className="row">
					<span className="row-icon accent">
						<UserCheck size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${offer.item_id}`)}>{t("{name} assigned you {title}", { name: name(offer.from_user_id), title: offer.item_title })}</Link>
					</div>
				</li>
			))}
			{declined.map((offer) => (
				<li key={offer.id} className="row">
					<span className="row-icon danger">
						<UserX size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${offer.item_id}`)}>{t("{name} declined {title}", { name: name(offer.to_user_id), title: offer.item_title })}</Link>
						{offer.response_note !== "" && <span className="plain quiet">{offer.response_note}</span>}
					</div>
				</li>
			))}
			{due.map((item) => (
				<li key={item.id} className="row">
					<span className="row-icon warn">
						<Clock size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{item.title}</Link>
					</div>
					<span className="quiet">{day(item.due_at as string)}</span>
				</li>
			))}
		</>
	);
}

/** Offers this person sent that nobody has answered. They come last, under their own heading, after every module's rows. */
export function WaitingRows() {
	const { t } = useI18n();
	const sent = useQuery({ queryKey: ["offers", "sent"], queryFn: () => listOffers("sent") });
	const waiting = (Array.isArray(sent.data) ? sent.data : []).filter((offer) => offer.state === "pending");
	if (waiting.length === 0) return null;
	return (
		<>
			<li className="rows-heading">
				<h2>{t("Waiting on others")}</h2>
			</li>
			{waiting.map((offer) => (
				<WaitingRow key={offer.id} offer={offer} />
			))}
		</>
	);
}

/** Home's line for a task whose agent's run ended with it holding the task, worded by how it ended. */
function stalledLine(item: Item, t: (text: string, values?: Record<string, string>) => string, name: (id: string) => string): string {
	const agent = agentOn(item) ?? item.stalled?.[0]?.user_id ?? "";
	const mark = item.stalled?.find((one) => one.user_id === agent) ?? item.stalled?.[0];
	const values = { name: name(agent), title: item.title };
	switch (mark?.state) {
		case "stopped":
			return t("You stopped {name} on {title}", values);
		case "failed":
			return t("{name}'s run failed on {title}", values);
		case "skipped":
			return t("{name}'s run was skipped on {title}", values);
		default:
			return t("{name} stopped without acting on {title}", values);
	}
}
