import { MessageCircleQuestion } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import type { Paged } from "../../lib/paged.tsx";
import { Avatar } from "../../lib/ui.tsx";
import { activity, type Entry } from "./activity.ts";
import type { Comment, Handoff, Item, ItemEvent, Question } from "./api.ts";
import { CommentBox } from "./CommentBox.tsx";
import { byCodeHost, CODE_HOST_NAME, codeHostLabel, eventKey, eventLabel } from "./events.ts";
import { signalActor, signalEventText } from "./signals.ts";
import { HandoffResult } from "./Questions.tsx";
import { Said } from "./Said.tsx";
import { stateLabel, type useItemType } from "./TypedItem.tsx";
import { usePeople } from "./usePeople.ts";

type T = ReturnType<typeof useI18n>["t"];
type Name = (id: string) => string;

/**
 * A task's Activity (活动): its comments, hand-offs, questions with their answers, and changes, newest first, with the comment
 * box at its top and older activity loading at its end. One place to read who did what, and what happened last.
 */
export function TaskActivity({
	item,
	type,
	comments,
	events,
	questions,
	handoffs,
	inputRef,
	posting,
	onPost,
}: {
	item: Item;
	type: ReturnType<typeof useItemType>;
	comments: Paged<Comment>;
	events: Paged<ItemEvent>;
	questions: Question[];
	handoffs: Map<string, Handoff>;
	inputRef: RefObject<HTMLTextAreaElement>;
	posting: boolean;
	onPost(body: string, mentions: string[]): Promise<unknown>;
}) {
	const { t } = useI18n();
	const entries = activity({ comments: comments.data ?? [], moreComments: comments.hasMore, events: events.data ?? [], moreEvents: events.hasMore, questions });
	const more = comments.hasMore || events.hasMore;
	return (
		<section className="always task-activity" aria-label={t("Activity")}>
			<h2>{t("Activity")}</h2>
			<CommentBox inputRef={inputRef} pending={posting} onSend={onPost} />
			<ol className="history timeline" data-testid="activity">
				{entries.map((entry) => (
					<ActivityEntry key={entry.key} entry={entry} item={item} type={type} handoffs={handoffs} />
				))}
			</ol>
			{more && (
				<button
					type="button"
					className="ghost small load-more"
					disabled={comments.loadingMore || events.loadingMore}
					onClick={() => {
						if (comments.hasMore) comments.loadMore();
						if (events.hasMore) events.loadMore();
					}}
				>
					{t(comments.loadingMore || events.loadingMore ? "Loading…" : "Show older activity")}
				</button>
			)}
		</section>
	);
}

function ActivityEntry({ entry, item, type, handoffs }: { entry: Entry; item: Item; type: ReturnType<typeof useItemType>; handoffs: Map<string, Handoff> }) {
	const { t } = useI18n();
	const { name, named } = usePeople();
	// A code host's move is GitHub's, not the hook's ID or a person's.
	const github = entry.kind === "handoff" && byCodeHost(entry.event.detail);
	// A trigger or a webhook is named as that, not by its ID.
	const shownName = (actor: string) => (github ? CODE_HOST_NAME : (signalActor(actor, t) ?? name(actor)));
	const head = (what: ReactNode, actor = entry.actor, at = entry.at) => (
		<div className="timeline-line">
			<strong>{shownName(actor)}</strong>
			{/* An agent account's ID starts with acc_, as auth-server issues them. */}
			{actor.startsWith("acc_") && <span className="pill">{t("Agent")}</span>} {what}
			<When at={at} />
		</div>
	);
	const dot = (actor = entry.actor) => (
		<span className="timeline-dot" aria-hidden="true">
			<Avatar name={shownName(actor)} size={22} />
		</span>
	);
	switch (entry.kind) {
		case "comment":
			return (
				<li id={`activity-${entry.key}`} className="timeline-entry comment" data-kind="comment">
					{dot()}
					<div className="timeline-body">
						{head(<span className="timeline-what">{t("Commented")}</span>)}
						<Said className="comment-text" text={named(entry.comment.body)} by={entry.actor} />
					</div>
				</li>
			);
		case "handoff": {
			const { event } = entry;
			return (
				<li id={`activity-${entry.key}`} className={`timeline-entry move ${String(event.detail.result ?? "")}`} data-kind="handoff" data-handoff={String(event.detail.handoff_id ?? "")}>
					{dot()}
					<div className="timeline-body">
						{head(
							<>
								<span>{github ? codeHostLabel(event.detail, (id) => item.workflow?.workflow.stages.find((stage) => stage.id === id)?.name ?? "", t) : t(eventLabel(eventKey(event)))}</span>
								<span className="timeline-what">
									{stageMove(event.detail, item)}
									{handedTo(event, name, t)}
								</span>
							</>,
						)}
						<HandoffResult handoff={handoffs.get(String(event.detail.handoff_id ?? ""))} item={item}>
							{entry.report !== undefined && <Said className="handoff-report" text={named(entry.report.body)} by={entry.report.author_id} />}
						</HandoffResult>
					</div>
				</li>
			);
		}
		case "question":
			return <QuestionEntry question={entry.question} name={name} />;
		case "changes":
			return (
				<li id={`activity-${entry.key}`} className="timeline-entry changes-line" data-kind="changes">
					{dot()}
					<div className="timeline-body">{head(<span className="timeline-what">{entry.events.map((event) => changeText(event, t)).join(" · ")}</span>, entry.actor, entry.events.at(-1)?.at ?? entry.at)}</div>
				</li>
			);
		case "event": {
			const { event } = entry;
			return (
				<li id={`activity-${entry.key}`} className="timeline-entry" data-kind="event">
					{dot()}
					<div className="timeline-body">
						{head(
							<>
								<span>{signalEventText(event, t) ?? t(eventLabel(eventKey(event)))}</span>
								<span className="timeline-what">
									{event.kind === "item.state_changed" && ` · ${stateLabel(type, String(event.detail.from_state ?? ""))} → ${stateLabel(type, String(event.detail.to_state ?? ""))}`}
									{handedTo(event, name, t)}
								</span>
							</>,
						)}
						{event.kind === "item.state_changed" && <MoveResult detail={event.detail} by={event.actor_user_id} />}
					</div>
				</li>
			);
		}
	}
}

/** A question where it was asked: who asked whom, the question, and how it ended, with the answer when there is one. */
function QuestionEntry({ question, name }: { question: Question; name: Name }) {
	const { t, dateTime } = useI18n();
	const passedOn = question.first_to !== question.to;
	return (
		<li id={`activity-${question.id}`} className={`timeline-entry question ${question.state}`} data-kind="question">
			<span className="timeline-dot" aria-hidden="true">
				<Avatar name={name(question.asker)} size={22} />
			</span>
			<div className="timeline-body">
				<div className="timeline-line">
					<strong>{name(question.asker)}</strong>
					{question.asker.startsWith("acc_") && <span className="pill">{t("Agent")}</span>}{" "}
					<span>
						<MessageCircleQuestion size={13} aria-hidden="true" /> {t("Asked {name} a question", { name: name(question.first_to) })}
					</span>
					<When at={question.asked_at} />
				</div>
				<div className="question-box">
					<Said text={question.question} by={question.asker} />
					{passedOn && (
						<p className="quiet small">
							{t("Passed on to {name}", { name: name(question.to) })}
							{question.readdressed_at !== undefined && ` · ${dateTime(question.readdressed_at)}`}
						</p>
					)}
					{question.state === "answered" && (
						<div className="question-answer">
							<div className="timeline-line">
								<Avatar name={name(question.answered_by ?? question.to)} size={18} />
								<strong>{t("{name} answered", { name: name(question.answered_by ?? question.to) })}</strong>
								{question.answered_at !== undefined && (
									<When at={question.answered_at} />
								)}
							</div>
							<Said text={question.answer ?? ""} by={question.answered_by ?? question.to} />
						</div>
					)}
					{question.state === "open" && <p className="quiet small">{t("Waiting for {name} to answer", { name: name(question.to) })}</p>}
					{question.state === "withdrawn" && (
						<p className="quiet small">
							{t("Withdrawn")}
							{question.ended_at !== undefined && ` · ${dateTime(question.ended_at)}`}
						</p>
					)}
					{question.state === "closed" && (
						<p className="quiet small">
							{t("Closed: {name} no longer holds the task", { name: name(question.asker) })}
							{question.ended_at !== undefined && ` · ${dateTime(question.ended_at)}`}
						</p>
					)}
				</div>
			</div>
		</li>
	);
}

/** What a typed item's move said and carried: its note, a reply and links, as its type let it. */
function MoveResult({ detail, by }: { detail: Record<string, unknown>; by: string }) {
	const payload = (detail.payload ?? {}) as { reply?: unknown; links?: unknown };
	const links = Array.isArray(payload.links) ? (payload.links as { url?: unknown; title?: unknown }[]).filter((link) => typeof link.url === "string" && link.url.startsWith("https://")) : [];
	const note = typeof detail.note === "string" ? detail.note : "";
	const reply = typeof payload.reply === "string" ? payload.reply : "";
	if (note === "" && reply === "" && links.length === 0) return null;
	return (
		<div className="move-result">
			{note !== "" && <Said text={note} by={by} />}
			{reply !== "" && <Said text={reply} by={by} />}
			{links.map((link) => (
				<a key={String(link.url)} href={String(link.url)} target="_blank" rel="noreferrer noopener">
					{typeof link.title === "string" && link.title !== "" ? link.title : String(link.url)}
				</a>
			))}
		</div>
	);
}

/** The stages a workflow move went between, by name while the workflow still has them. */
function stageMove(detail: Record<string, unknown>, item: Item): string {
	const stages = item.workflow?.workflow.stages ?? [];
	const named = (id: unknown) => stages.find((stage) => stage.id === id)?.name;
	const from = named(detail.from_stage),
		to = named(detail.to_stage);
	if (from === undefined && to === undefined) return "";
	// A start has no stage before it: name only where it went.
	if (from === undefined) return ` · ${to}`;
	// A pass along one of a split's ways says which, by its when.
	const when = typeof detail.when === "string" && detail.when !== "" ? ` · ${detail.when}` : "";
	return ` · ${from} → ${to ?? "…"}${when}`;
}

/**
 * Who a send, reassignment or workflow move went to, so a hand-off between teammates reads in the activity. A send that
 * would have passed the task between agents once too often went to the sender's manager instead, and says so; a move
 * that would have spent more than the coordinator's budget went to the person to escalate to, and says so too.
 */
function handedTo(event: { kind: string; detail: Record<string, unknown> }, name: Name, t: T): string {
	if (event.kind === "agent.resumed" && typeof event.detail.user_id === "string") return ` · ${name(event.detail.user_id)}`;
	if (!["offer.sent", "offer.assigned", "item.reassigned", "workflow.moved"].includes(event.kind)) return "";
	const to = event.detail.to;
	if (typeof to !== "string" || to === "") return "";
	const meant = event.detail.redirected_from;
	if (event.detail.reason === "agent_loop" && typeof meant === "string" && meant !== "") {
		return ` · ${t("to {name} instead of {meant}, because agents passed it on too often", { name: name(to), meant: name(meant) })}`;
	}
	if (event.detail.reason === "coordinator") return ` · ${t("to {name}, escalated by the coordinator", { name: name(to) })}`;
	if (event.detail.reason === "autonomy_spent") return ` · ${t("to {name}, because the coordinator's budget is spent", { name: name(to) })}`;
	return ` · ${t("to {name}", { name: name(to) })}`;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** When an entry happened: how long ago, within a week, else its date; the full date and time on hover. */
/** A small change's words: a file's name with the file, which people look for in the list. */
function changeText(event: ItemEvent, t: T): string {
	const detail = event.detail ?? {};
	const file = typeof detail.name === "string" ? detail.name : typeof detail.file_name === "string" ? detail.file_name : "";
	if (file !== "") {
		if (event.kind === "file.added") return t("Added file {name}", { name: file });
		if (event.kind === "file.replaced") return t("Replaced file {name}", { name: file });
		if (event.kind === "file.removed") return t("Removed file {name}", { name: file });
	}
	return t(eventLabel(eventKey(event)));
}

function When({ at }: { at: string }) {
	const { ago, date, dateTime } = useI18n();
	const time = Date.parse(at);
	return (
		<time className="timeline-when" dateTime={at} title={dateTime(at)}>
			{Date.now() - time < WEEK_MS ? ago(time) : date(at)}
		</time>
	);
}
