import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Bot, MessageSquarePlus, Sparkles, ChevronLeft, ChevronRight, Columns3, Crown, FileQuestion, ListTodo, LogOut, Plus, Radar, Route, Settings, UsersRound, X } from "lucide-react";
import { type FormEvent, Fragment, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { LoadMore, usePaged } from "../../lib/paged.tsx";
import { Avatar, Dialog, Empty, Skeleton, useFeedback } from "../../lib/ui.tsx";
import { useRefreshSessions, useWorkspace } from "../../shell/workspace.ts";
import { createConversation } from "../../lib/agent.ts";
import { useRecordPanels } from "../index.tsx";
import { advanceItem, claimItem, createItem, createWorkGroup, getWorkGroup, type Item, itemsPage, listTriggers, type WorkGroupRole, workGroupRef, workGroupsPage, listUnits, putAtStage, putWorkGroupMember, removeWorkGroupMember, type WorkGroup, updateWorkGroup } from "./api.ts";
import { NewTeamDialog, TeamSetup } from "../agents/Teams.tsx";
import { setTeammatePaused, type Teammate } from "../agents/teammates.ts";
import { ArchiveWorkGroupDialog } from "../agents/WindDown.tsx";
import { WorkGroupCharter } from "./Charter.tsx";
import { ConnectionsCard } from "./Connections.tsx";
import { FindingsView, useFindings } from "./Findings.tsx";
import { PersonPicker } from "./PersonPicker.tsx";
import { isClosed, ItemRow } from "./TasksPage.tsx";
import { RunnerWaiting, useNoRunner, useRunners } from "./runners.tsx";
import { findingCount } from "./signals.ts";
import { TriggersCard } from "./Triggers.tsx";
import { MemberFacts, TeamBoard, useTeammates } from "./team.tsx";
import { usePeople } from "./usePeople.ts";
import { WorkGroupWorkflow, workflowImpact } from "./Workflow.tsx";

export function WorkGroupsPage() {
	const { t, describe } = useI18n();
	const { path, isAdmin } = useWorkspace();
	const { unit } = usePeople();
	const client = useQueryClient();
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const [wizard, setWizard] = useState(false);
	const [archived, setArchived] = useState(false);
	const lists = usePaged(["work-groups", archived], (cursor) => workGroupsPage(cursor, archived));
	const add = useMutation({
		mutationFn: () => createWorkGroup(name),
		onSuccess: (list) => {
			setName("");
			void client.invalidateQueries({ queryKey: ["work-groups"] });
			// A new list is empty, so the next step is on its own page: add work and people.
			navigate(path(`work-groups/${list.id}`));
		},
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (name.trim() !== "" && !add.isPending) add.mutate();
	};
	return (
		<div className="page">
			<header className="page-head">
				<h1>{t("Work groups")}</h1>
				{isAdmin && !archived && (
					<button type="button" className="ghost" onClick={() => setWizard(true)}>
						<Sparkles size={15} aria-hidden="true" />
						{t("From a template")}
					</button>
				)}
			</header>
			{wizard && <NewTeamDialog onClose={() => setWizard(false)} />}
			<p className="quiet">{t("People and agent teammates working together. Each work group has its tasks, and can have a workflow and a charter.")}</p>
			{!archived && (
				<form className="add-row" onSubmit={submit}>
					<input value={name} maxLength={200} placeholder={t("New work group")} aria-label={t("New work group")} onChange={(event) => setName(event.target.value)} />
					<button type="submit" className="primary" disabled={name.trim() === "" || add.isPending}>
						<Plus size={15} aria-hidden="true" />
						{t("Add")}
					</button>
				</form>
			)}
			{add.isError && <p className="inline-error" role="alert">{describe(add.error)}</p>}
			{lists.isPending && <Skeleton />}
			{lists.isSuccess && lists.data?.length === 0 && <Empty icon={ListTodo} title={t(archived ? "No archived work groups." : "No work groups yet.")} />}
			<ul className="rows">
				{lists.data?.map((list) => (
					<li key={list.id} className="row">
						<span className="row-icon accent">
							<UsersRound size={16} aria-hidden="true" />
						</span>
						<div className="row-main">
							<Link to={path(`work-groups/${list.id}`)}>{list.name}</Link>
							<span className="quiet">{summary(list, t, unit)}</span>
						</div>
						{list.has_workflow === true && <span className="pill">{t("Workflow")}</span>}
						{(list.counts?.unclaimed ?? 0) > 0 && <span className="pill doing">{t("{n} to claim", { n: list.counts?.unclaimed ?? 0 })}</span>}
						<ChevronRight size={16} className="quiet" aria-hidden="true" />
					</li>
				))}
			</ul>
			<LoadMore list={lists} />
			<p>
				<button type="button" className="link" onClick={() => setArchived(!archived)}>
					{t(archived ? "Back to current work groups" : "Show archived work groups")}
				</button>
			</p>
		</div>
	);
}

function summary(list: WorkGroup, t: ReturnType<typeof useI18n>["t"], unit: (id: string) => string): string {
	const parts = [t("{n} open", { n: list.counts?.open ?? 0 }), ((list.counts?.members ?? 0) === 1 ? t("1 member") : t("{n} members", { n: list.counts?.members ?? 0 }))];
	if (list.org_unit_id && unit(list.org_unit_id) !== "") parts.push(t("Linked to {unit}", { unit: unit(list.org_unit_id) }));
	return parts.join(" · ");
}

/** The page's own views, or the key of a tab another module adds (`recordPanels` on `collab:work_group`). */
type View = "board" | "tasks" | "workflow" | "findings" | "people" | (string & {});

export function WorkGroupPage() {
	const { id = "" } = useParams();
	const { t, describe } = useI18n();
	const { toast, confirm } = useFeedback();
	const { path, me, isAdmin, agent, profile } = useWorkspace();
	const client = useQueryClient();
	const navigate = useNavigate();
	const refreshSessions = useRefreshSessions();
	const panels = useRecordPanels("collab:work_group");
	const { name: nameOf, unit } = usePeople();
	const [title, setTitle] = useState("");
	const [showDone, setShowDone] = useState(false);
	const [editing, setEditing] = useState(false);
	const [archiving, setArchiving] = useState(false);
	const [params, setParams] = useSearchParams();
	const noRunner = useNoRunner();
	const runners = useRunners();
	const teammates = useTeammates();
	const list = useQuery({ queryKey: ["work-group", id], queryFn: () => getWorkGroup(id), retry: false });
	const items = usePaged(["items", "work-group", id], (cursor) => itemsPage(`view=work_group&work_group=${id}`, cursor));
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["work-group", id] });
		void client.invalidateQueries({ queryKey: ["work-groups"] });
		void client.invalidateQueries({ queryKey: ["items"] });
	};
	const failed = (error: Error) => toast(describe(error));
	const add = useMutation({
		mutationFn: () => createItem({ title, work_group_id: id, unowned: true, client_ref: crypto.randomUUID() }),
		onSuccess: () => {
			setTitle("");
			refresh();
		},
	});
	const claim = useMutation({ mutationFn: claimItem, onSuccess: refresh, onError: failed });
	const start = useMutation({ mutationFn: (item: string) => putAtStage(item), onSuccess: refresh, onError: failed });
	const pass = useMutation({ mutationFn: (item: string) => advanceItem(item, "pass", ""), onSuccess: refresh, onError: failed });
	const move = useMutation({ mutationFn: ({ item, stage }: { item: string; stage: string }) => putAtStage(item, stage), onSuccess: refresh, onError: failed });
	const addMember = useMutation({ mutationFn: (user: string) => putWorkGroupMember(id, user), onSuccess: refresh, onError: failed });
	const setRole = useMutation({ mutationFn: ({ user, role }: { user: string; role: WorkGroupRole }) => putWorkGroupMember(id, user, role), onSuccess: refresh, onError: failed });
	const removeMember = useMutation({ mutationFn: (user: string) => removeWorkGroupMember(id, user), onSuccess: refresh, onError: failed });
	const archive = useMutation({ mutationFn: (archived: boolean) => updateWorkGroup(id, { archived }), onSuccess: refresh, onError: failed });
	// A conversation about this work group: its agent reads the group's memory, and nothing of the group is sent as text.
	const ask = useMutation({
		mutationFn: () => createConversation(agent, profile, list.data?.name ?? t("New conversation"), { about: [workGroupRef(id)] }),
		onSuccess: (sessionId) => {
			refreshSessions();
			navigate(path(`c/${sessionId}`));
		},
		onError: failed,
	});
	const leave = useMutation({
		mutationFn: () => removeWorkGroupMember(id, me.user_id),
		onSuccess: () => {
			refresh();
			toast(t("You left {name}", { name: list.data?.name ?? "" }));
			navigate(path("work-groups"));
		},
		onError: failed,
	});

	if (list.error instanceof ApiError && list.error.status === 404) {
		return (
			<div className="page">
				<Empty icon={FileQuestion} title={t("This work group is gone, or you no longer have access")} />
			</div>
		);
	}
	const members = list.data?.members ?? [];
	const mine = members.find((member) => member.user_id === me.user_id);
	const isOwner = mine?.role === "owner";
	const owners = members.filter((member) => member.role === "owner").length;
	const isArchived = Boolean(list.data?.archived_at);
	// A list keeps an owner, and a team's member comes back with the next sync, so neither can leave.
	const canLeave = mine !== undefined && mine.source === "manual" && !(isOwner && owners === 1);
	const loaded = Array.isArray(items.data) ? items.data : [];
	// Open work first, and what's still unclaimed before what someone has taken.
	const open = loaded.filter((item) => !isClosed(item)).toSorted((a, b) => Number(a.owners.length > 0) - Number(b.owners.length > 0));
	const done = loaded.filter(isClosed);
	const workflow = list.data?.workflow;
	const first = workflow?.stages[0];
	// On a list with a workflow, open tasks group by stage in the route's order, then those not on it.
	const counts = Object.fromEntries((workflow?.stages ?? []).map((stage) => [stage.id ?? "", open.filter((item) => item.stage === stage.id).length]));
	const groups =
		workflow === undefined
			? []
			: [
					...workflow.stages.map((stage) => ({ key: stage.id ?? stage.name, title: t("{stage} · {holders}", { stage: stage.name, holders: stage.holders.map(nameOf).join(" / ") }), items: open.filter((item) => item.stage === stage.id) })),
					{ key: "off", title: t("Not on the workflow"), items: open.filter((item) => item.stage === undefined || !workflow.stages.some((stage) => stage.id === item.stage)) },
				].filter((group) => group.items.length > 0);
	const askRemove = async (user: string) => {
		const impact = workflowImpact(workflow, user, true, t, nameOf);
		if (impact.length === 0 || (await confirm({ title: t("Remove {name}?", { name: nameOf(user) }), body: impact.join(" "), action: t("Remove") }))) removeMember.mutate(user);
	};
	const askRole = async (user: string, role: WorkGroupRole) => {
		const impact = role === "member" ? workflowImpact(workflow, user, false, t, nameOf) : [];
		if (impact.length === 0 || (await confirm({ title: t("Make {name} a member?", { name: nameOf(user) }), body: impact.join(" "), action: t("Change") }))) setRole.mutate({ user, role });
	};
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (title.trim() !== "" && !add.isPending) add.mutate();
	};
	const askLeave = async () => {
		if (await confirm({ title: t("Leave this work group?"), body: t("You keep tasks you own or collaborate on. An owner can add you back."), action: t("Leave") })) leave.mutate();
	};
	// Archiving asks what becomes of the agent teammates that work only for this work group.
	const askArchive = () => setArchiving(true);
	const resume = useMutation({
		mutationFn: (account: string) => setTeammatePaused(teammates.get(account) as Teammate, false),
		onSuccess: () => void client.invalidateQueries({ queryKey: ["teammates"] }),
		onError: failed,
	});
	const row = (item: Item) => (
		<ItemRow key={item.id} item={item} editable onList>
			{item.owners.length === 0 ? (
				!isClosed(item) &&
				(first !== undefined && !isArchived ? (
					<button type="button" className="ghost small" disabled={start.isPending} onClick={() => start.mutate(item.id)}>
						{t("Start at {stage}", { stage: first.name })}
					</button>
				) : (
					<button type="button" className="ghost small" disabled={claim.isPending} onClick={() => claim.mutate(item.id)}>
						{t("Claim")}
					</button>
				))
			) : (
				<span className="owners">
					<span className="avatars" aria-hidden="true">
						{item.owners.map((user) => (
							<Avatar key={user} name={nameOf(user)} size={22} />
						))}
					</span>
					<span className="quiet">{item.owners.map(nameOf).join(t(", "))}</span>
				</span>
			)}
		</ItemRow>
	);
	const view: View = (() => {
		const asked = params.get("view") as View | null;
		if (asked === "board" && workflow === undefined) return "tasks";
		return asked ?? (workflow !== undefined ? "board" : "tasks");
	})();
	const setView = (next: View) => setParams(next === (workflow !== undefined ? "board" : "tasks") ? {} : { view: next }, { replace: true });
	const agents = members.filter((member) => member.user_id.startsWith("acc_")).length;
	const findings = useFindings(id, mine !== undefined && !isArchived);
	const waiting = findingCount(findings.data ?? []);
	const rules = useQuery({ queryKey: ["triggers", id], queryFn: () => listTriggers(id), enabled: mine !== undefined, retry: false });
	const hasRules = (rules.data?.triggers.length ?? 0) > 0;
	const stalled = (workflow?.stages ?? []).filter((stage) => stage.holders.some((holder) => noRunner.has(holder)));
	const tabs: { id: View; label: string; icon: typeof ListTodo; count?: number }[] = [
		...(workflow !== undefined ? [{ id: "board" as View, label: t("Board"), icon: Columns3, count: open.length }] : []),
		{ id: "tasks", label: t("Tasks"), icon: ListTodo, count: open.length },
		...(workflow !== undefined || isOwner || hasRules ? [{ id: "workflow" as View, label: t("Workflow and charter"), icon: Route }] : []),
		// Findings that wait show to everyone on the work group; its owners always have the tab, to see that nothing waits.
		...(waiting > 0 || isOwner ? [{ id: "findings" as View, label: t("Findings"), icon: Radar, ...(waiting > 0 ? { count: waiting } : {}) }] : []),
		{ id: "people", label: t("People"), icon: UsersRound, count: members.length },
		...(mine !== undefined || isAdmin ? panels.map((panel) => ({ id: panel.key, label: t(panel.label), icon: panel.icon })) : []),
	];
	const panel = panels.find((each) => each.key === view);
	const addForm = !isArchived && (
		<form className="add-row" onSubmit={submit}>
			<input value={title} maxLength={300} placeholder={workflow?.auto_start === true && first !== undefined ? t("Add a task: it starts at {stage}", { stage: first.name }) : t("Add a task")} aria-label={t("Add a task")} onChange={(event) => setTitle(event.target.value)} />
			<button type="submit" className="primary" disabled={title.trim() === "" || add.isPending}>
				<Plus size={15} aria-hidden="true" />
				{t("Add")}
			</button>
		</form>
	);
	const finished = done.length > 0 && (
		<>
			<p>
				<button type="button" className="link" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
					{t(showDone ? "Hide finished ({n})" : "Show finished ({n})", { n: done.length })}
				</button>
			</p>
			{showDone && <ul className="rows">{done.map(row)}</ul>}
		</>
	);
	return (
		<div className="page">
			<Link className="crumb" to={path("work-groups")}>
				<ChevronLeft size={16} aria-hidden="true" />
				{t("Work groups")}
			</Link>
			<header className="page-head team-head">
				<div className="team-head-main">
					<h1>
						{list.data?.name}
					</h1>
					<div className="team-facts">
						<button type="button" className="link team-facts-people" onClick={() => setView("people")}>
							<span className="team-people" aria-hidden="true">
								{members.slice(0, 6).map((member) => (
									<span key={member.user_id}>
										<Avatar name={nameOf(member.user_id)} size={22} />
									</span>
								))}
							</span>
							{[
								members.length - agents === 1 ? t("1 person") : t("{n} people", { n: members.length - agents }),
								...(agents === 0 ? [] : [agents === 1 ? t("1 agent") : t("{n} agents", { n: agents })]),
							].join(t(", "))}
						</button>
						{workflow !== undefined && (
							<span>
								<Crown size={13} aria-hidden="true" />
								{t("Led by {name}", { name: nameOf(workflow.lead) })}
							</span>
						)}
						{workflow !== undefined && (
							<span>
								<Route size={13} aria-hidden="true" />
								{workflow.stages.map((stage) => stage.name).join(" → ")}
							</span>
						)}
					</div>
					{list.data?.charter !== undefined && view !== "workflow" && (
						<p className="team-charter-line">
							<button type="button" className="link" onClick={() => setView("workflow")}>
								{t("Charter")}
							</button>
							{": "}
							{list.data.charter.text}
						</p>
					)}
				</div>
				{!isArchived && (
					<button type="button" className="ghost" disabled={ask.isPending || list.data === undefined} onClick={() => ask.mutate()}>
						<MessageSquarePlus size={15} aria-hidden="true" />
						{t("Ask about this work group")}
					</button>
				)}
				{isOwner && !isArchived && (
					<button type="button" className="ghost" onClick={() => setEditing(true)}>
						<Settings size={15} aria-hidden="true" />
						{t("Work group settings")}
					</button>
				)}
			</header>
			{list.data?.org_unit_id && unit(list.data.org_unit_id) !== "" && <p className="quiet">{t("Everyone in {unit} is on this work group.", { unit: unit(list.data.org_unit_id) })}</p>}
			{isArchived && (
				<p className="banner card-banner">
					<Archive size={15} aria-hidden="true" />
					{t("This work group is archived, so nothing new can be added.")}
					{isOwner && (
						<button type="button" className="link" disabled={archive.isPending} onClick={() => archive.mutate(false)}>
							{t("Restore")}
						</button>
					)}
				</p>
			)}
			{list.data !== undefined && !isArchived && <TeamSetup list={list.data} onDone={refresh} />}
			<div className="team-tabs" role="tablist" aria-label={t("Views of this work group")}>
				{tabs.map((tab) => (
					<button key={tab.id} type="button" role="tab" aria-selected={view === tab.id} onClick={() => setView(tab.id)}>
						<tab.icon size={14} aria-hidden="true" />
						{tab.label}
						{tab.count !== undefined && <span className="board-count">{tab.count}</span>}
					</button>
				))}
			</div>
			{view === "board" && list.data !== undefined && (
				<>
					{addForm}
					{add.isError && <p className="inline-error" role="alert">{describe(add.error)}</p>}
					<RunnerWaiting holders={stalled.flatMap((stage) => stage.holders)} stages={stalled.map((stage) => stage.name)} noRunner={noRunner} />
					{items.isPending ? <Skeleton /> : <TeamBoard list={list.data} items={open} noRunner={noRunner} onStart={isArchived ? undefined : (item) => start.mutate(item)} starting={start.isPending} onMove={isOwner && !isArchived ? (item, stage) => move.mutate({ item, stage }) : undefined} onPass={(item) => pass.mutate(item)} passing={pass.isPending} />}
					<LoadMore list={items} label="Load more tasks" />
					{finished}
				</>
			)}
			{view === "tasks" && (
				<>
					{addForm}
					{add.isError && <p className="inline-error" role="alert">{describe(add.error)}</p>}
					{items.isPending && <Skeleton />}
					{items.isSuccess && open.length === 0 && <Empty icon={ListTodo} title={t(done.length === 0 ? "Nothing here." : "All of this work group's tasks are done.")} />}
					{workflow === undefined ? (
						<ul className="rows">{open.map(row)}</ul>
					) : (
						<ul className="rows">
							{groups.map((group) => (
								<Fragment key={group.key}>
									<li className="rows-heading">
										<h2>
											{group.title} <span className="quiet">{group.items.length}</span>
										</h2>
									</li>
									{group.items.map(row)}
								</Fragment>
							))}
						</ul>
					)}
					{finished}
					<LoadMore list={items} label="Load more tasks" />
				</>
			)}
			{view === "workflow" && list.data !== undefined && (
				<>
					<WorkGroupWorkflow list={list.data} isOwner={isOwner && !isArchived} onSaved={refresh} counts={counts} />
					<WorkGroupCharter list={list.data} isOwner={isOwner && !isArchived} onSaved={refresh} />
					<TriggersCard list={list.data} isOwner={isOwner && !isArchived} />
					<ConnectionsCard list={list.data} isOwner={isOwner && !isArchived} />
				</>
			)}
			{view === "findings" && list.data !== undefined && <FindingsView list={list.data} isOwner={isOwner && !isArchived} />}
			{view === "people" && (
				<section aria-label={t("People")} className="team-members">
					{items.isSuccess && (
						<p className="quiet">
							{open.length === 0
								? t("No open tasks.")
								: t("{open} open: {claimed} claimed, {waiting} waiting to be claimed.", { open: open.length, claimed: open.filter((item) => item.owners.length > 0).length, waiting: open.filter((item) => item.owners.length === 0).length })}
						</p>
					)}
					{[
						{ key: "people", title: t("People"), group: members.filter((member) => !member.user_id.startsWith("acc_")) },
						{ key: "agents", title: t("Agent teammates"), group: members.filter((member) => member.user_id.startsWith("acc_")) },
					]
						.filter((part) => part.group.length > 0)
						.map((part) => (
							<Fragment key={part.key}>
								<h3>{part.title}</h3>
								<ul className="people">
									{part.group.map((member) => {
										const who = nameOf(member.user_id);
										const lastOwner = member.role === "owner" && owners === 1;
										return (
											<li key={member.user_id}>
												<Avatar name={who} size={24} />
												<span className="team-member-name">
													{who}
													{member.user_id.startsWith("acc_") && <Bot size={12} className="quiet" aria-label={t("Agent")} />}
												</span>
												<MemberFacts user={member.user_id} workflow={workflow} runners={runners} teammates={teammates} />
												{items.isSuccess && <MemberWork tasks={open.filter((item) => item.owners.includes(member.user_id))} />}
												{member.source === "org" && <span className="quiet">{t("From a linked unit")}</span>}
												{isAdmin && teammates.get(member.user_id)?.state === "paused" && (
													<button type="button" className="ghost small" disabled={resume.isPending} onClick={() => resume.mutate(member.user_id)}>
														{t("Resume")}
													</button>
												)}
												{isOwner && !lastOwner ? (
													<select className="compact" value={member.role} aria-label={t("Role of {name}", { name: who })} disabled={setRole.isPending} onChange={(event) => void askRole(member.user_id, event.target.value as WorkGroupRole)}>
														<option value="owner">{t("Owner")}</option>
														<option value="member">{t("Member")}</option>
													</select>
												) : (
													<span className="quiet">{t(member.role === "owner" ? "Owner" : "Member")}</span>
												)}
												{isOwner && member.source === "manual" && !lastOwner && member.user_id !== me.user_id && (
													<button type="button" className="icon-button" aria-label={t("Remove {name}", { name: who })} onClick={() => void askRemove(member.user_id)}>
														<X size={14} aria-hidden="true" />
													</button>
												)}
											</li>
										);
									})}
								</ul>
							</Fragment>
						))}
					{isOwner && <PersonPicker label={t("Add member")} placeholder={t("Add a person or agent teammate")} exclude={members.map((member) => member.user_id)} disabled={addMember.isPending} onPick={(user) => addMember.mutate(user)} />}
					{canLeave && (
						<p className="team-leave">
							<button type="button" className="ghost small" disabled={leave.isPending} onClick={() => void askLeave()}>
								<LogOut size={14} aria-hidden="true" />
								{t("Leave work group")}
							</button>
						</p>
					)}
				</section>
			)}
			{panel !== undefined && (mine !== undefined || isAdmin) && list.data !== undefined && <panel.Panel id={id} name={list.data.name} member={mine !== undefined} owner={isOwner} />}
			{editing && list.data !== undefined && <WorkGroupSettings list={list.data} onArchive={() => { setEditing(false); askArchive(); }} onClose={() => setEditing(false)} onSaved={refresh} />}
			{archiving && list.data !== undefined && <ArchiveWorkGroupDialog list={list.data} onArchive={() => archive.mutateAsync(true)} onClose={() => setArchiving(false)} />}
		</div>
	);
}

/** What a member is working on in this work group: their open tasks, the first two by title. */
function MemberWork({ tasks }: { tasks: Item[] }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	if (tasks.length === 0) return <span className="member-work quiet">{t("Nothing claimed")}</span>;
	return (
		<span className="member-work">
			<span className="quiet">{t("Working on")}</span>
			{tasks.slice(0, 2).map((item) => (
				<Link key={item.id} to={path(`tasks/${item.id}`)}>
					{item.title}
				</Link>
			))}
			{tasks.length > 2 && <span className="quiet">{t("and {n} more", { n: tasks.length - 2 })}</span>}
		</span>
	);
}

/** Name and team link for a list owner. Archiving asks first, from the page. */
function WorkGroupSettings({ list, onArchive, onClose, onSaved }: { list: WorkGroup; onArchive(): void; onClose(): void; onSaved(): void }) {
	const { t, describe } = useI18n();
	const { tenant } = useWorkspace();
	const [name, setName] = useState(list.name);
	const [team, setTeam] = useState(list.org_unit_id ?? "");
	const units = useQuery({ queryKey: ["units", tenant], queryFn: listUnits, staleTime: 60_000 });
	const save = useMutation({
		mutationFn: () => updateWorkGroup(list.id, { ...(name.trim() !== list.name ? { name: name.trim() } : {}), ...(team !== (list.org_unit_id ?? "") ? { org_unit_id: team } : {}) }),
		onSuccess: () => {
			onSaved();
			onClose();
		},
	});
	const changed = name.trim() !== list.name || team !== (list.org_unit_id ?? "");
	return (
		<Dialog label={t("Work group settings")} onClose={onClose}>
			<h2>{t("Work group settings")}</h2>
			<label>
				{t("Name")}
				<input value={name} maxLength={200} onChange={(event) => setName(event.target.value)} />
			</label>
			<label>
				{t("Linked unit")}
				<select value={team} onChange={(event) => setTeam(event.target.value)}>
					<option value="">{t("Not linked")}</option>
					{(units.data ?? []).map((unit) => (
						<option key={unit.id} value={unit.id}>
							{unit.name}
						</option>
					))}
				</select>
			</label>
			<p className="outcome">{t("Everyone in a linked unit joins the work group, and leaves it when they leave the unit. People you add yourself stay either way.")}</p>
			{save.isError && <p className="inline-error" role="alert">{describe(save.error)}</p>}
			<div className="dialog-actions">
				<button type="button" className="ghost danger-text" onClick={onArchive}>
					<Archive size={14} aria-hidden="true" />
					{t("Archive work group")}
				</button>
				<span className="spacer" />
				<button type="button" className="ghost" onClick={onClose}>
					{t("Cancel")}
				</button>
				<button type="button" className="primary" disabled={!changed || name.trim() === "" || save.isPending} onClick={() => save.mutate()}>
					{t("Save")}
				</button>
			</div>
		</Dialog>
	);
}
