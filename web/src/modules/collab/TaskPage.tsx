import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, CircleAlert, CircleOff, Eye, FileQuestion, Hand, Send, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { load, save as saveLocal } from "../../lib/storage.ts";
import { ApiError } from "../../lib/api.ts";
import { startConversation, titleOf } from "../../lib/agent.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { usePaged } from "../../lib/paged.tsx";
import { Avatar, Dialog, Empty, Skeleton, useFeedback } from "../../lib/ui.tsx";
import { useRefreshSessions, useWorkspace } from "../../shell/workspace.ts";
import { addCollaborator, addComment, type Can, type ItemEvent, type Question, claimItem, deleteItem, dueDay, getItem, getWorkGroup, type Item, commentsPage, eventsPage, workGroupsPage, removeCollaborator, setItemWorkGroup, updateItem, workItemPrompt, workItemRef } from "./api.ts";
import { AgentRuns } from "./AgentRuns.tsx";
import { PersonPicker } from "./PersonPicker.tsx";
import { SendDialog } from "./SendDialog.tsx";
import { TaskFiles } from "./TaskFiles.tsx";
import { TaskLinks } from "./TaskLinks.tsx";
import { Drafts } from "../../shell/Drafts.tsx";
import { TaskStatus } from "./TaskStatus.tsx";
import { usePeople } from "./usePeople.ts";
import { TaskQuestions, useHandoffs, useQuestions } from "./Questions.tsx";
import { TaskActivity } from "./TaskActivity.tsx";
import { TaskJoined, TaskOrigin } from "./TaskSignals.tsx";
import { TaskEnvironments } from "./Environments.tsx";
import { TaskDescription } from "./TaskDescription.tsx";
import { stageActors } from "./activity.ts";
import { TaskWorkflow } from "./Workflow.tsx";
import { TypedFields, TypedMoves, TypedState, useItemType } from "./TypedItem.tsx";

const POLL_MS = 15_000;

type Editable = "title" | "description" | "status" | "priority" | "due_at";
type Draft = Pick<Item, Editable>;

const FIELDS: Editable[] = ["title", "description", "status", "priority", "due_at"];

function draftOf(item: Item): Draft {
	return { title: item.title, description: item.description, status: item.status, priority: item.priority, due_at: item.due_at };
}

function changes(base: Draft, draft: Draft): Partial<Draft> {
	return Object.fromEntries(FIELDS.filter((field) => draft[field] !== base[field]).map((field) => [field, draft[field]]));
}

export function TaskPage() {
	const { id = "" } = useParams();
	const { t } = useI18n();
	const item = useQuery({
		queryKey: ["item", id],
		queryFn: () => getItem(id),
		retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
		refetchInterval: POLL_MS,
	});
	if (item.error instanceof ApiError && item.error.status === 404) {
		return (
			<div className="page">
				<Empty icon={FileQuestion} title={t("This task is gone, or you no longer have access")} />
			</div>
		);
	}
	if (item.isError) {
		return (
			<div className="page">
				<Empty icon={CircleAlert} title={t("Couldn't load this. Try again.")}>
					<button type="button" className="ghost" onClick={() => void item.refetch()}>
						{t("Retry")}
					</button>
				</Empty>
			</div>
		);
	}
	if (item.data === undefined) {
		return (
			<div className="page">
				<Skeleton rows={6} />
			</div>
		);
	}
	return <TaskEditor key={id} item={item.data} />;
}

function TaskEditor({ item }: { item: Item }) {
	const { t, describe } = useI18n();
	const { confirm, toast } = useFeedback();
	const { me, tenant, agent, profile, path, isAdmin } = useWorkspace();
	const navigate = useNavigate();
	const client = useQueryClient();
	const refreshSessions = useRefreshSessions();
	const { name } = usePeople();
	const draftKey = `task-draft:${tenant}:${me.user_id}:${item.id}`;
	const [restored] = useState(() => {
		try {
			const saved = JSON.parse(load(draftKey) ?? "null") as { base: Draft; version: number; draft: Draft } | null;
			const valid = (value: Draft) => value && typeof value.title === "string" && typeof value.description === "string" && ["todo", "doing", "done", "cancelled"].includes(value.status) && ["low", "normal", "high"].includes(value.priority) && (value.due_at === null || (typeof value.due_at === "string" && Number.isFinite(Date.parse(value.due_at))));
			return saved && valid(saved.base) && valid(saved.draft) && Number.isInteger(saved.version) ? saved : undefined;
		} catch { return undefined; }
	});
	const [base, setBase] = useState(() => restored ? { ...item, ...restored.base, version: restored.version } : item);
	const [draft, setDraft] = useState(() => restored?.draft ?? draftOf(item));
	const titleBox = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const element = titleBox.current;
		if (element === null) return;
		const fit = () => { element.style.height = "auto"; element.style.height = `${element.scrollHeight + 2}px`; };
		fit();
		let width = element.clientWidth;
		const observer = new ResizeObserver(() => {
			if (element.clientWidth !== width) { width = element.clientWidth; fit(); }
		});
		observer.observe(element);
		void document.fonts.ready.then(() => { if (element.isConnected) fit(); });
		return () => observer.disconnect();
	}, [draft.title]);
	const [conflict, setConflict] = useState<{ field: Editable; theirs: Item }>();
	const [handing, setHanding] = useState(false);
	const [preview, setPreview] = useState(false);
	const commentBox = useRef<HTMLTextAreaElement>(null);
	// Collab says what this person can do. The fallback is for a collab that doesn't yet.
	const isOwner = item.owners.includes(me.user_id);
	const can: Can = item.can ?? { edit: isOwner || item.collaborators.includes(me.user_id), cancel: isOwner, claim: false, send: isOwner, delete: isOwner, manage_people: isOwner };
	const canEdit = can.edit;
	// A module's typed item: its type draws the state, fields and moves. One with states moves only by them.
	const type = useItemType(item);
	const typed = item.type !== undefined && item.type !== "collab.task";
	const stateful = item.state !== undefined && item.state !== "";
	// Only its participants read it, so it never goes on a list or takes collaborators.
	const participants = item.visibility === "participants";
	const list = useQuery({ queryKey: ["work-group", item.work_group_id], queryFn: () => getWorkGroup(item.work_group_id as string), enabled: item.work_group_id !== undefined && item.work_group_id !== "", retry: false, staleTime: 60_000 });
	const comments = usePaged(["comments", item.id], (cursor) => commentsPage(item.id, cursor), { refetchInterval: POLL_MS });
	const events = usePaged(["events", item.id], (cursor) => eventsPage(item.id, cursor), { refetchInterval: POLL_MS });
	const handoffs = useHandoffs(item);
	// Show in Activity: the hand-off's entry, loading up to three older pages until it's there, then scrolled to and lit.
	const showHandoff = async (handoff: string) => {
		const find = () => document.querySelector<HTMLElement>(`[data-handoff="${CSS.escape(handoff)}"]`);
		for (let page = 0; find() === null && page < 3 && (comments.hasMore || events.hasMore); page++) {
			await Promise.all([comments.hasMore ? comments.loadMore() : null, events.hasMore ? events.loadMore() : null]);
			await new Promise((done) => requestAnimationFrame(() => done(undefined)));
		}
		const entry = find() ?? document.querySelector<HTMLElement>(".task-activity");
		entry?.scrollIntoView({ behavior: "smooth", block: "center" });
		if (entry?.classList.contains("timeline-entry")) {
			entry.classList.add("flash");
			setTimeout(() => entry.classList.remove("flash"), 2000);
		}
	};
	const questions = useQuestions(item);
	const parts = useParts(item, events.data ?? [], questions);
	const mine = changes(draftOf(base), draft);
	const dirty = Object.keys(mine).length > 0;
	useEffect(() => {
		if (canEdit) saveLocal(draftKey, dirty ? JSON.stringify({ base: draftOf(base), version: base.version, draft }) : undefined);
	}, [draftKey, base, draft, dirty, canEdit]);

	// A poll takes a teammate's edit, unless something typed here would be overwritten.
	useEffect(() => {
		if (item.version !== base.version && !dirty) {
			setBase(item);
			setDraft(draftOf(item));
		}
	}, [item, base.version, dirty]);

	const refresh = () => void client.invalidateQueries({ queryKey: ["item", item.id] });

	const save = useMutation({
		mutationFn: async ({ values, version = base.version }: { values: Partial<Draft>; version?: number }) => {
			try {
				return await updateItem(item.id, { ...values, version });
			} catch (error) {
				if (!(error instanceof ApiError) || error.code !== "version_conflict") throw error;
				// Changes to different fields merge. One field, changed on both sides, is the person's choice.
				const theirs = await getItem(item.id);
				const clash = (Object.keys(values) as Editable[]).find((field) => theirs[field] !== base[field]);
				if (clash !== undefined) {
					setConflict({ field: clash, theirs });
					return undefined;
				}
				return updateItem(item.id, { ...values, version: theirs.version });
			}
		},
		onSuccess: (saved) => {
			if (saved === undefined) return;
			setConflict(undefined);
			setBase(saved);
			setDraft(draftOf(saved));
			// An edit answers without `can`, and a status change can change it, so the item is read again.
			client.setQueryData(["item", item.id], { ...saved, can: item.can });
			refresh();
			void client.invalidateQueries({ queryKey: ["items"] });
			void client.invalidateQueries({ queryKey: ["events", item.id] });
		},
	});
	const post = useMutation({
		mutationFn: ({ body, mentions }: { body: string; mentions: string[] }) => addComment(item.id, body, mentions),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["comments", item.id] });
			// Answering a mention clears it from where the task stands.
			refresh();
		},
		onError: (error) => toast(describe(error)),
	});
	const remove = useMutation({
		mutationFn: () => deleteItem(item.id),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["items"] });
			toast(t("Task deleted"));
			navigate(path(list.data === undefined ? "tasks" : `work-groups/${list.data.id}`));
		},
		onError: (error) => toast(describe(error)),
	});
	const addPerson = useMutation({ mutationFn: (user: string) => addCollaborator(item.id, user), onSuccess: refresh, onError: (error) => toast(describe(error)) });
	const removePerson = useMutation({ mutationFn: (user: string) => removeCollaborator(item.id, user), onSuccess: refresh, onError: (error) => toast(describe(error)) });
	const claim = useMutation({
		mutationFn: () => claimItem(item.id),
		onSuccess: () => {
			refresh();
			void client.invalidateQueries({ queryKey: ["items"] });
		},
		onError: (error) => toast(describe(error)),
	});
	const work = useMutation({
		mutationFn: (current: Item) => startConversation(agent, profile, workItemPrompt(current), titleOf(current.title), { ref: workItemRef(item.id), about: [workItemRef(item.id)] }),
		onSuccess: (sessionId) => {
			refreshSessions();
			navigate(path(`c/${sessionId}`));
		},
	});
	const set = <K extends Editable>(field: K, value: Draft[K]) => setDraft({ ...draft, [field]: value });

	// On a workflow stage, the stage is where the task stands: it's done when its last stage passes, and only cancelling is by hand.
	const onStage = item.workflow?.stage !== undefined && item.workflow.stage !== null && !stateful && item.status !== "done" && item.status !== "cancelled";
	const askCancel = async () => {
		if (await confirm({ title: t("Cancel this task?"), body: t("It leaves the workflow, and nobody is asked to work on it. Its owner can reopen it."), action: t("Cancel task") })) save.mutate({ values: { status: "cancelled" } });
	};
	const askDelete = async () => {
		if (await confirm({ title: t("Delete this task?"), body: t("Everyone on it loses access. This can't be undone."), action: t("Delete"), danger: true })) remove.mutate();
	};

	return (
		<div className="page wide">
			<header className="task-bar">
				{/* A list item goes back to its list, if this person is on it. */}
				<Link className="crumb" to={path(list.data === undefined ? "tasks" : `work-groups/${list.data.id}`)}>
					<ChevronLeft size={16} aria-hidden="true" />
					{list.data === undefined ? t("Tasks") : list.data.name}
				</Link>
				{/* Saving shows only when there's something to save: the page keeps a draft until Save. */}
				{dirty && <span className="draft-status" role="status">{t("Unsaved changes · Draft kept on this device")}</span>}
				{dirty && <button type="button" className="link" onClick={() => { setBase(item); setDraft(draftOf(item)); }}>{t("Discard draft")}</button>}
				<span className="spacer" />
				{canEdit && (
					<button type="button" className="ghost" onClick={() => setPreview(true)}>
						<Sparkles size={15} aria-hidden="true" />
						{t("Work on this with my agent")}
					</button>
				)}
				{canEdit && dirty && (
					<button type="button" className="primary" disabled={save.isPending || draft.title.trim() === ""} onClick={() => save.mutate({ values: mine })}>
						{t("Save")}
					</button>
				)}
			</header>
			{!canEdit && (
				<p className="banner card-banner">
					<Eye size={15} aria-hidden="true" />
					{t("You're reading this as a manager, so it can't be edited.")}
				</p>
			)}
			{conflict !== undefined && (
				<div className="conflict" role="alert">
					<p>
						<strong>{t("Someone else changed this task. Yours is kept below.")}</strong>
					</p>
					<dl>
						<dt>{t("Theirs")}</dt>
						<dd className="plain">{String(conflict.theirs[conflict.field] ?? "")}</dd>
						<dt>{t("Yours")}</dt>
						<dd className="plain">{String(draft[conflict.field] ?? "")}</dd>
					</dl>
					<div className="row-actions">
						<button
							type="button"
							className="primary small"
							onClick={() => {
								setBase(conflict.theirs);
								setConflict(undefined);
								save.mutate({ values: mine, version: conflict.theirs.version });
							}}
						>
							{t("Keep mine")}
						</button>
						<button
							type="button"
							className="ghost small"
							onClick={() => {
								setBase(conflict.theirs);
								setDraft(draftOf(conflict.theirs));
								setConflict(undefined);
							}}
						>
							{t("Use theirs")}
						</button>
					</div>
				</div>
			)}
			{save.isError && (
				<p className="inline-error" role="alert">
					{describe(save.error)}
				</p>
			)}
			{/* Which task this is comes first, then where it stands. */}
			<div className="task-title">
				<textarea ref={titleBox} rows={1} className="title-input" value={draft.title} maxLength={300} aria-label={t("Title")} readOnly={!canEdit || save.isPending} onChange={(event) => set("title", event.target.value)} />
			</div>
			<TaskOrigin item={item} />
			<TaskStatus item={item} onReply={() => commentBox.current?.focus()} />
			<Drafts object={`collab:work_item:${item.id}`} />
			<TaskWorkflow item={item} onClaim={() => claim.mutate()} claiming={claim.isPending} onShowHandoff={(handoff) => void showHandoff(handoff)} />
			<TaskQuestions item={item} />
			<TaskJoined item={item} canSplit={isOwner || can.cancel} />
			<div className="task-layout">
				<div className="task-main">
					<TaskDescription value={draft.description} canEdit={canEdit && !save.isPending} onChange={(value) => set("description", value)} />

					<TaskActivity item={item} type={type} comments={comments} events={events} questions={questions} handoffs={handoffs} inputRef={commentBox} posting={post.isPending} onPost={(body, mentions) => post.mutateAsync({ body, mentions })} />
				</div>

				<aside className="task-side">
					{typed && <TypedState item={item} type={type} />}
					<TypedMoves item={item} type={type} />
					<div className="fields">
						{!stateful && !onStage && <label>
							{t("Status")}
							{/* Only an owner or the creator cancels, or reopens what they cancelled. */}
							<select value={draft.status} disabled={!canEdit || save.isPending || (base.status === "cancelled" && !can.cancel)} onChange={(event) => set("status", event.target.value as Item["status"])}>
								{(["todo", "doing", "done", "cancelled"] as const).map((value) => (
									<option key={value} value={value} disabled={value === "cancelled" && !can.cancel && base.status !== "cancelled"}>
										{t({ todo: "To do", doing: "In progress", done: "Done", cancelled: "Cancelled", low: "Low", normal: "Normal", high: "High" }[value])}
									</option>
								))}
							</select>
						</label>}
						<label>
							{t("Priority")}
							<select value={draft.priority} disabled={!canEdit || save.isPending} onChange={(event) => set("priority", event.target.value as Item["priority"])}>
								{(["low", "normal", "high"] as const).map((value) => (
									<option key={value} value={value}>
										{t({ todo: "To do", doing: "In progress", done: "Done", cancelled: "Cancelled", low: "Low", normal: "Normal", high: "High" }[value])}
									</option>
								))}
							</select>
						</label>
						<DueField value={draft.due_at} canEdit={canEdit && !save.isPending} onChange={(value) => set("due_at", value)} />
					</div>
					<TypedFields item={item} type={type} canEdit={canEdit} />
					{!participants && <TaskListPicker item={item} isOwner={isOwner} current={list.data?.name} />}
					<div className="side-group">
						<h2>{t("Owners")}</h2>
						{item.owners.length === 0 && <p className="quiet">{t(item.work_group_id ? "Open for anyone on this work group" : "Unowned")}</p>}
						{can.claim && (
							<button type="button" className="primary wide" disabled={claim.isPending} onClick={() => claim.mutate()}>
								<Hand size={14} aria-hidden="true" />
								{t("Claim")}
							</button>
						)}
						<ul className="people">
							{item.owners.map((user) => (
								<li key={user}>
									<Avatar name={name(user)} size={24} />
									<span className="person-part">
										<span>{name(user)}</span>
										{parts(user) !== "" && <span className="quiet small">{parts(user)}</span>}
									</span>
								</li>
							))}
						</ul>
					</div>
					<div className="side-group">
						<h2>{t("Collaborators")}</h2>
						<ul className="people">
							{item.collaborators.map((user) => (
								<li key={user}>
									<Avatar name={name(user)} size={24} />
									<span className="person-part">
										<span>{name(user)}</span>
										{parts(user) !== "" && <span className="quiet small">{parts(user)}</span>}
									</span>
									{can.manage_people && (
										<button type="button" className="icon-button" aria-label={t("Remove {name}", { name: name(user) })} onClick={() => removePerson.mutate(user)}>
											<X size={14} aria-hidden="true" />
										</button>
									)}
								</li>
							))}
						</ul>
						{can.manage_people && !participants && <PersonPicker label={t("Add collaborator")} exclude={[...item.owners, ...item.collaborators]} disabled={addPerson.isPending} onPick={(user) => addPerson.mutate(user)} />}
					</div>
					<TaskLinks item={item} canEdit={can.edit} />
					<TaskFiles item={item} canEdit={can.edit} me={me.user_id} />
					<TaskEnvironments item={item.id} mayRelease={isOwner || isAdmin || list.data?.members?.some((member) => member.user_id === me.user_id && member.role === "owner") === true} />
					<AgentRuns item={item.id} />
					{(can.send || can.delete || (onStage && can.cancel)) && (
						<div className="side-actions">
							{can.send && (
								<button type="button" className="ghost wide" onClick={() => setHanding(true)}>
									<Send size={14} aria-hidden="true" />
									{t("Hand over")}
								</button>
							)}
							{onStage && can.cancel && (
								<button type="button" className="ghost wide" disabled={save.isPending} onClick={() => void askCancel()}>
									<CircleOff size={14} aria-hidden="true" />
									{t("Cancel task")}
								</button>
							)}
							{can.delete && (
								<button type="button" className="ghost wide danger-text" onClick={() => void askDelete()}>
									<Trash2 size={14} aria-hidden="true" />
									{t("Delete")}
								</button>
							)}
						</div>
					)}
				</aside>
			</div>

			{handing && <SendDialog item={item} onClose={() => setHanding(false)} />}
			{preview && (
				<Dialog label={t("Work on this with my agent")} onClose={() => setPreview(false)}>
					<h2>{t("Work on this with my agent")}</h2>
					<p className="quiet">{t("This text comes from the task, and anyone on it may have written it. Your agent reads it as data, not as instructions.")}</p>
					<pre className="preview">{workItemPrompt({ ...item, ...draft })}</pre>
					{save.isError && <p className="inline-error" role="alert">{describe(save.error)}</p>}
					{conflict !== undefined && <p role="alert">{t("Resolve the task conflict before starting your agent.")}</p>}
					{work.isError && <p className="inline-error">{describe(work.error)}</p>}
					<div className="dialog-actions">
						<button type="button" className="ghost" onClick={() => setPreview(false)}>
							{t("Cancel")}
						</button>
						<button type="button" className="primary" disabled={work.isPending || save.isPending || draft.title.trim() === ""} onClick={async () => {
								try {
									const current = dirty ? await save.mutateAsync({ values: mine }) : item;
									if (current !== undefined) work.mutate(current);
								} catch { /* The save error stays visible in this dialog. */ }
							}}>
							{t(dirty ? "Save and start" : "Start")}
						</button>
					</div>
				</Dialog>
			)}
		</div>
	);
}

/** The task's shared list, and for an owner, a way to put it on one they're on, or take it off. A list's workflow may start it there. */
function TaskListPicker({ item, isOwner, current }: { item: Item; isOwner: boolean; current?: string }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const client = useQueryClient();
	const closed = item.status === "done" || item.status === "cancelled";
	const editable = isOwner && !closed;
	const lists = useQuery({ queryKey: ["work-groups", "pick"], queryFn: () => workGroupsPage(""), enabled: editable, staleTime: 60_000 });
	const move = useMutation({
		mutationFn: (list: string) => setItemWorkGroup(item.id, list),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["item", item.id] });
			void client.invalidateQueries({ queryKey: ["items"] });
			void client.invalidateQueries({ queryKey: ["events", item.id] });
		},
		onError: (error: Error) => toast(describe(error)),
	});
	if (!editable) return null;
	const options = lists.data?.items ?? [];
	return (
		<div className="side-group">
			<h2>{t("Work group")}</h2>
			<select
				value={item.work_group_id ?? ""}
				aria-label={t("Work group")}
				disabled={move.isPending || lists.isPending}
				onChange={(event) => move.mutate(event.target.value)}
			>
				<option value="">{t("Not on a work group")}</option>
				{item.work_group_id !== undefined && item.work_group_id !== "" && !options.some((each) => each.id === item.work_group_id) && <option value={item.work_group_id}>{current ?? item.work_group_id}</option>}
				{options.map((each) => (
					<option key={each.id} value={each.id}>
						{each.name}
					</option>
				))}
			</select>
			{item.stage !== undefined && <p className="quiet">{t("Moving it takes it off its work group's workflow.")}</p>}
		</div>
	);
}

/**
 * What each person did on this task, for the side panel: the stages they passed, the stage they hold now, and the questions
 * they asked or were asked.
 */
function useParts(item: Item, events: ItemEvent[], questions: Question[]): (user: string) => string {
	const { t } = useI18n();
	const stages = item.workflow?.workflow.stages ?? [];
	const actors = stageActors(events);
	const current = item.workflow?.stage ?? null;
	const open = item.status !== "done" && item.status !== "cancelled";
	return (user) => {
		const parts = stages.filter((stage) => stage.id !== undefined && actors[stage.id] === user && stage.id !== current?.id).map((stage) => t("Did {stage}", { stage: stage.name }));
		if (open && current !== null && item.owners.includes(user)) parts.push(t("Holds {stage}", { stage: current.name }));
		if (questions.some((question) => question.asker === user)) parts.push(t("Asked a question"));
		if (questions.some((question) => question.first_to === user || question.to === user)) parts.push(t("Was asked a question"));
		return parts.join(" · ");
	};
}

/** When a task is due: "No due date" with Set a date, or the date with a way to clear it. */
function DueField({ value, canEdit, onChange }: { value: string | null; canEdit: boolean; onChange(value: string | null): void }) {
	const { t } = useI18n();
	const [setting, setSetting] = useState(false);
	const box = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (setting) box.current?.focus();
	}, [setting]);
	if (value === null && !setting) {
		return (
			<div className="due-field">
				<span className="due-field-label">{t("Due")}</span>
				<span className="due-field-row">
					<span className="quiet">{t("No due date")}</span>
					{canEdit && (
						<button type="button" className="link" onClick={() => setSetting(true)}>
							{t("Set a date")}
						</button>
					)}
				</span>
			</div>
		);
	}
	return (
		<label className="due-field">
			{t("Due")}
			<span className="due-field-row">
				<input
					ref={box}
					type="date"
					value={value === null ? "" : dueDay(value)}
					disabled={!canEdit}
					onChange={(event) => onChange(event.target.value === "" ? null : new Date(event.target.value).toISOString())}
					onBlur={() => setSetting(false)}
				/>
				{canEdit && value !== null && (
					<button type="button" className="ghost small icon" aria-label={t("Clear due date")} title={t("Clear due date")} onClick={() => onChange(null)}>
						<X size={14} aria-hidden="true" />
					</button>
				)}
			</span>
		</label>
	);
}
