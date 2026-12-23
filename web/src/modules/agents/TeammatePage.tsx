import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bot, CircleAlert, Copy, KeyRound, LockKeyhole, Pause, Play, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMemberName } from "../../admin/members.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog, Empty, Setting, Skeleton } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { useRecordPanels } from "../index.tsx";
import { getWorkGroup, listItems, workItemOf } from "../collab/api.ts";
import { AgentWorkBadge, agentOn, useAgentWork } from "../collab/agentWork.tsx";
import { StageChip } from "../collab/team.tsx";
import { runCause } from "../collab/events.ts";
import { PersonPicker } from "../collab/PersonPicker.tsx";
import { TestPanel, TestPanelBoundary } from "../../skills/TestPanel.tsx";
import "../../skills/skills.css";
import { Customize } from "./AgentPage.tsx";
import { HostingCard, hostingOf, RunnerMachine } from "./Hosting.tsx";
import { listConnectors } from "../../connectors/api.ts";
import { getAgentSettings } from "./api.ts";
import {
	connectedRunners,
	createTeammate,
	COORDINATOR_INSTRUCTIONS,
	EXTERNAL_ROLES,
	type ExternalRole,
	type Firing,
	finishTeammate,
	getIntake,
	getIntakeAutomation,
	getTeammate,
	type Intake,
	intakeWorkGroups,
	listTeammates,
	newRunnerKey,
	MAX_DESCRIPTION,
	needsUpdate,
	partsOf,
	putIntake,
	removeTeammate,
	revokeRunnerKey,
	setTeammatePaused,
	type Teammate,
	testIntake,
	updateIntakeAutomation,
	updateTeammate,
} from "./teammates.ts";

const MAX_TEXT = 32 * 1024;

/** The Teammates card on an agent's page: the teammates built on it, and a way to add one. */
export function TeammatesCard({ agent, title, external = false }: { agent: string; title: string; external?: boolean }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const [adding, setAdding] = useState(false);
	const teammates = useQuery({ queryKey: ["teammates"], queryFn: listTeammates });
	const mine = (teammates.data ?? []).filter((one) => one.agent === agent && one.state !== "removed");
	// Polled, so a runner shows up here as soon as someone starts one.
	const runners = useQuery({ queryKey: ["connected-runners"], queryFn: connectedRunners, enabled: external, refetchInterval: 10_000 });
	return (
		<div className="card" data-testid="agent-teammates">
			<h2>{t("Agent teammates")}</h2>
			<p className="quiet">{t("Agents with their own place in the org, built on {agent}. People send them work as tasks, and they answer on the task.", { agent: title })}</p>
			{external && <p className="quiet">{t("{agent} runs outside t10: each teammate's work is done by a runner your team runs beside its code, with a runner key from the teammate's page.", { agent: title })}</p>}
			{teammates.isLoading && <Skeleton rows={2} />}
			{mine.length > 0 && (
				<ul className="plain-list">
					{mine.map((one) => (
						<li key={one.id}>
							<Link to={path(`teammates/${encodeURIComponent(one.id)}`)}>
								<Bot size={14} aria-hidden="true" /> {one.title}
							</Link>
							{one.state === "paused" && <span className="pill warn">{t("Paused")}</span>}
							{external && runners.data !== undefined && (
								<RunnerPill count={runners.data[one.account] ?? 0} />
							)}
						</li>
					))}
				</ul>
			)}
			<div className="row-actions">
				<button type="button" className="button ghost small" onClick={() => setAdding(true)}>
					<Plus size={13} aria-hidden="true" /> {t("New agent teammate")}
				</button>
			</div>
			{adding && <NewTeammateDialog agent={agent} external={external} onClose={() => setAdding(false)} />}
		</div>
	);
}

function NewTeammateDialog({ agent, external, onClose }: { agent: string; external: boolean; onClose(): void }) {
	const { t, language } = useI18n();
	const { tenant, path } = useWorkspace();
	const navigate = useNavigate();
	const client = useQueryClient();
	const nameOf = useMemberName();
	const [title, setTitle] = useState("");
	const [description, setDescription] = useState("");
	const [manager, setManager] = useState("");
	const [instructions, setInstructions] = useState("");
	// An external teammate's agent has a shell beside the team's code, so only its manager sends it work until
	// someone opens it up.
	const [everyone, setEveryone] = useState(!external);
	// The agent's published connectors. A shared one starts on, unless unticked here; one each person signs in to isn't
	// for a teammate, which has no person to sign in. An external teammate's agent runs on a runner outside t10.
	const connectors = useQuery({ queryKey: ["connectors"], queryFn: listConnectors, retry: false, enabled: !external });
	const assigned = (connectors.data?.connectors ?? []).filter((c) => c.state === "published" && (c.live?.agents ?? []).includes(agent));
	const shared = assigned.filter((c) => c.live?.auth.kind !== "oauth_user");
	const personal = assigned.filter((c) => c.live?.auth.kind === "oauth_user");
	const [unticked, setUnticked] = useState<string[]>([]);
	const chosen = shared.map((c) => c.name).filter((name) => !unticked.includes(name));
	const create = useMutation({
		mutationFn: () => createTeammate({ tenant, agent, title: title.trim(), description, manager, unit: "", instructions, everyone, external, connectors: chosen }),
		onSuccess: (made) => {
			void client.invalidateQueries({ queryKey: ["teammates"] });
			navigate(path(`teammates/${encodeURIComponent(made.id)}`));
		},
	});
	// Connectors are chosen from the list, so it has to have answered first; one that can't be read starts it with none.
	const ready = title.trim() !== "" && manager !== "" && !create.isPending && (external || !connectors.isPending);
	return (
		<Dialog label={t("New agent teammate")} onClose={onClose}>
			<h2>{t("New agent teammate")}</h2>
			<label className="field">
				<span>{t("Name")}</span>
				<input value={title} maxLength={60} placeholder={t("Such as Lead desk")} onChange={(event) => setTitle(event.target.value)} />
			</label>
			<label className="field">
				<span>{t("What it's for")}</span>
				<input value={description} maxLength={MAX_DESCRIPTION} placeholder={t("Such as Qualifies inbound leads and hands them to reps.")} onChange={(event) => setDescription(event.target.value.replace(/[\u0000-\u001f\u007f]+/g, " "))} data-testid="teammate-description" />
				<span className="quiet">{t("One line. With its name, it's who the teammate says it is.")}</span>
			</label>
			<div className="field">
				<span>{t("Manager")}</span>
				{manager === "" ? (
					<PersonPicker label={t("Manager")} exclude={[]} onPick={setManager} />
				) : (
					<p>
						{nameOf(manager)}{" "}
						<button type="button" className="link" onClick={() => setManager("")}>
							{t("Change")}
						</button>
					</p>
				)}
				<span className="quiet">{t("They answer for its work: it sends them what it can't finish, and they can approve what it does.")}</span>
			</div>
			<label className="field">
				<span>{t("Instructions")}</span>
				<textarea rows={6} value={instructions} maxLength={MAX_TEXT} placeholder={t("What work it takes, what it declines, and how it works on a task.")} onChange={(event) => setInstructions(event.target.value)} data-testid="teammate-instructions" />
			</label>
			<div>
				<p className="quiet">
					{t("Start from a role:")}{" "}
					{/* Roles that work in the code run beside it, on a runner; a coordinator works only on tasks, so any agent may be one. */}
					{((external ? Object.keys(EXTERNAL_ROLES) : ["coordinator"]) as ExternalRole[]).map((role, i) => (
						<span key={role}>
							{i > 0 && " · "}
							<button type="button" className="link" onClick={() => setInstructions(role === "coordinator" ? COORDINATOR_INSTRUCTIONS[language] : EXTERNAL_ROLES[role])} data-testid={`teammate-role-${role}`}>
								{{ builder: t("Builder"), reviewer: t("Reviewer"), tester: t("Tester"), coordinator: t("Coordinator") }[role]}
							</button>
						</span>
					))}
				</p>
				{external && <p className="quiet">{t("Roles name the teammates they send work to, such as Reviewer. Change the names to your teammates'. With no instructions, it builds and sends the item back.")}</p>}
				<p className="quiet">{t("A coordinator leads a work group's workflow: make it the lead in the workflow's settings.")}</p>
			</div>
			{(shared.length > 0 || personal.length > 0) && (
				<fieldset className="field" data-testid="teammate-connectors">
					<legend>{t("Connectors")}</legend>
					{shared.map((c) => (
						<label key={c.id} className="with-label">
							<input
								type="checkbox"
								checked={!unticked.includes(c.name)}
								onChange={(event) => setUnticked((list) => (event.target.checked ? list.filter((name) => name !== c.name) : [...list, c.name]))}
								data-testid={`teammate-connector-${c.name}`}
							/>
							<span>{c.title}</span>
						</label>
					))}
					{shared.length > 0 && <span className="quiet">{t("Ticked ones are on from its first run. Change them later on its Tools tab.")}</span>}
					{personal.length > 0 && (
						<span className="quiet" data-testid="teammate-connectors-personal">
							{t("Not for a teammate, because each person signs in to them: {names}.", { names: personal.map((c) => c.title).join(", ") })}
						</span>
					)}
				</fieldset>
			)}
			<label className="with-label permission">
				<input type="checkbox" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} />
				<span>{t("Anyone in the organization can send it work")}</span>
			</label>
			{external && <p className="quiet">{t("Its agent can run commands beside your code, so let only the people who own that code send it work.")}</p>}
			<p className="quiet">{t("It starts with no business roles, so it reads only the tasks it's on. Give it roles under Administration, People.")}</p>
			{create.isError && (
				<p className="error" role="alert">
					{t("It wasn't created fully. Open it under Agent teammates to finish.")}
				</p>
			)}
			<div className="dialog-actions">
				<button type="button" onClick={onClose}>
					{t("Cancel")}
				</button>
				<button type="button" className="primary" disabled={!ready} onClick={() => create.mutate()}>
					{t("Create")}
				</button>
			</div>
		</Dialog>
	);
}

/** `/t/<tenant>/teammates/<id>`: one agent teammate: what it does, who may send it work, and what it did lately. */
export function TeammatePage() {
	const { id = "" } = useParams();
	const { t } = useI18n();
	const { isAdmin, path, tenant } = useWorkspace();
	const client = useQueryClient();
	const navigate = useNavigate();
	const nameOf = useMemberName();
	const panels = useRecordPanels("auth:account");
	const view = useQuery({ queryKey: ["teammate", id], queryFn: () => getTeammate(id), enabled: isAdmin });
	const teammate = view.data?.teammate;
	const parts = useQuery({ queryKey: ["teammate-parts", teammate?.account], queryFn: () => partsOf(teammate!.account), enabled: teammate !== undefined });
	const automation = parts.data?.automation;
	const firings = useQuery({ queryKey: ["teammate-firings", automation?.id], queryFn: () => getIntakeAutomation(automation!.id), enabled: automation !== undefined });
	const settings = useQuery({ queryKey: ["agent-settings"], queryFn: getAgentSettings, enabled: isAdmin });
	const agentEntry = settings.data?.agents.find((entry) => entry.name === teammate?.agent);
	const external = agentEntry?.external === true;
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["teammate", id] });
		void client.invalidateQueries({ queryKey: ["teammate-parts"] });
		void client.invalidateQueries({ queryKey: ["teammates"] });
	};
	const finish = useMutation({ mutationFn: (t: Teammate) => finishTeammate(t, { everyone: false, notify: "", external }), onSuccess: refresh });
	const pause = useMutation({ mutationFn: ({ t, paused }: { t: Teammate; paused: boolean }) => setTeammatePaused(t, paused), onSuccess: refresh });
	const [removing, setRemoving] = useState(false);
	const [testing, setTesting] = useState(false);
	const prepare = useRef<() => Promise<void>>(async () => undefined);
	const remove = useMutation({
		mutationFn: (t: Teammate) => removeTeammate(tenant, t),
		onSuccess: (_, t) => {
			refresh();
			navigate(path(`agents/${encodeURIComponent(t.agent)}`));
		},
	});

	if (!isAdmin) {
		return (
			<div className="page">
				<Empty icon={LockKeyhole} title={t("Only this tenant's admins can open this page.")} />
			</div>
		);
	}
	if (view.isError) {
		return (
			<div className="page">
				<Empty icon={Bot} title={t("No such teammate.")} />
			</div>
		);
	}
	if (teammate === undefined || view.data === undefined) {
		return (
			<div className="page">
				<Skeleton rows={6} />
			</div>
		);
	}
	const receiving = parts.data !== undefined && parts.data.automation !== undefined;
	const removed = teammate.state === "removed";
	// A try runs the intake automation on the teammate's own account and the admin's draft, simulated.
	const tryAs = async (text: string) => {
		await prepare.current();
		if (automation === undefined) throw new Error(t("It has no intake automation yet, so it can't be tried. Finish setting it up first."));
		return testIntake(automation.id, REF.test(text) ? { ref: text } : { text });
	};
	return (
		<div className={testing ? "skill-layout testing" : "skill-layout"}>
			<div className="page skill-page" data-testid="teammate-page">
				<Link to={path(`agents/${encodeURIComponent(teammate.agent)}`)} className="skills-back">
					<ArrowLeft size={14} aria-hidden="true" /> {t("Back to the agent")}
				</Link>
				<header className="skill-head">
					<div>
						<h1>
							<Bot size={20} aria-hidden="true" /> {teammate.title}
						</h1>
						<span className="quiet">
							{t("Built on {agent}", { agent: agentEntry?.title ?? teammate.agent })}
							{external && ` · ${t("Runs beside your code")}`}
						</span>
					</div>
					{!removed && (
						<div className="row-actions">
							<button type="button" className="button ghost small" disabled={pause.isPending} onClick={() => pause.mutate({ t: teammate, paused: teammate.state !== "paused" })}>
								{teammate.state === "paused" ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />} {teammate.state === "paused" ? t("Resume") : t("Pause")}
							</button>
							<button type="button" className="button ghost small danger" onClick={() => setRemoving(true)}>
								<Trash2 size={13} aria-hidden="true" /> {t("Remove")}
							</button>
						</div>
					)}
				</header>
				{receiving && !removed && needsUpdate(parts.data.automation!, external) && (
					<div className="card warn" role="status" data-testid="needs-update">
						<p>
							<CircleAlert size={14} aria-hidden="true" /> {t("Needs an update: its intake doesn't hear questions, or doesn't start from the brief.")}
						</p>
						<button type="button" className="primary small" disabled={finish.isPending} onClick={() => finish.mutate(teammate)}>
							{t("Update it")}
						</button>
					</div>
				)}
				{parts.isSuccess && !receiving && !removed && (
					<div className="card warn" role="status">
						<p>
							<CircleAlert size={14} aria-hidden="true" /> {t("Not receiving work: it has no intake automation yet.")}
						</p>
						<button type="button" className="primary small" disabled={finish.isPending} onClick={() => finish.mutate(teammate)}>
							{t("Finish setting it up")}
						</button>
					</div>
				)}
				<div className="card">
					<h2>{t("Status")}</h2>
					{!removed && <Description teammate={teammate} onSaved={refresh} />}
					<Setting title={t("State")}>
						<span className={teammate.state === "active" ? "pill" : "pill warn"}>{t(teammate.state === "active" ? "Active" : teammate.state === "paused" ? "Paused" : "Removed")}</span>
					</Setting>
					{automation?.notify_user !== undefined && automation.notify_user !== "" && <Setting title={t("Its notices go to")}>{nameOf(automation.notify_user)}</Setting>}
				</div>
				{!removed && <TeammateTeams account={teammate.account} />}
				{!removed && external && <HostingCard key={view.data.config.version} id={id} view={view.data} onSaved={refresh} />}
				{!removed && automation?.target === "external" && hostingOf(view.data).mode !== "t10" && <RunnerCard automation={automation.id} />}
				{!removed && <Customize scope={{ kind: "teammate", id, agent: teammate.agent, account: teammate.account, name: teammate.title }} testing={testing} onTest={setTesting} prepare={prepare} />}
				{!removed && <WhoMaySend account={teammate.account} onSaved={refresh} />}
				{/* Only tenant admins open this page, and they answer for every agent account. */}
				{panels.map((panel) => (
					<panel.Panel key={`${panel.module}:${panel.key}`} id={teammate.account} name={teammate.title} member owner />
				))}
				<div className="card">
					<h2>{t("Recent runs")}</h2>
					{(firings.data?.firings ?? []).length === 0 ? (
						<p className="quiet">{t("Nothing yet. It runs when work reaches it.")}</p>
					) : (
						<ul className="plain-list">
							{firings.data!.firings.map((f) => (
								<li key={f.id}>
									<span className={f.state === "failed" ? "pill warn" : "pill"}>{f.state}</span> {new Date(f.scheduled_for).toLocaleString()}
									<RunCause firing={f} nameOf={nameOf} />
									{f.problem !== undefined && f.problem !== "" && <span className="quiet"> {f.problem}</span>}
									{/* Its conversation is its account's, which nobody opens directly: the task shows its work. */}
									{workItemOf(f.ref) !== undefined && (
										<span className="quiet">
											{" · "}
											<Link to={path(`tasks/${workItemOf(f.ref)}`)}>{t("Open task")}</Link>
										</span>
									)}
								</li>
							))}
						</ul>
					)}
				</div>
				{removing && (
					<Dialog label={t("Remove this teammate?")} onClose={() => setRemoving(false)}>
						<h2>{t("Remove this teammate?")}</h2>
						<p>{t("It stops running, its account leaves the organization, and its tasks move as anyone's do when they leave.")}</p>
						<div className="dialog-actions">
							<button type="button" onClick={() => setRemoving(false)}>
								{t("Cancel")}
							</button>
							<button type="button" className="primary danger" disabled={remove.isPending} onClick={() => remove.mutate(teammate)}>
								{t("Remove")}
							</button>
						</div>
					</Dialog>
				)}
			</div>
			{testing && (
				<TestPanelBoundary message={t("The test chat stopped working. Close it and open it again.")} closeLabel={t("Close")} onClose={() => setTesting(false)}>
					<TestPanel
						agent={teammate.agent}
						name={teammate.title}
						title={t("Try as {name}", { name: teammate.title })}
						prepare={() => prepare.current()}
						start={tryAs}
						onClose={() => setTesting(false)}
					/>
				</TestPanelBoundary>
			)}
		</div>
	);
}

/** A work item's reference, such as collab:work_item:wi_1, which a try takes as the record the run is about. */
const REF = /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*:\S+$/;

/** The one line that, with its name, is who the teammate says it is. It changes at once, without a publish. */
function Description({ teammate, onSaved }: { teammate: Teammate; onSaved(): void }) {
	const { t } = useI18n();
	const [text, setText] = useState(teammate.description ?? "");
	const save = useMutation({ mutationFn: () => updateTeammate(teammate.id, { description: text.trim() }), onSuccess: onSaved });
	const changed = text.trim() !== (teammate.description ?? "");
	return (
		<Setting title={t("What it's for")} hint={t("One line. With its name, it's who the teammate says it is.")}>
			<span className="row-actions">
				<input value={text} maxLength={MAX_DESCRIPTION} onChange={(event) => setText(event.target.value.replace(/[\r\n]+/g, " "))} aria-label={t("What it's for")} data-testid="teammate-description" />
				{changed && (
					<button type="button" className="primary small" disabled={save.isPending} onClick={() => save.mutate()} data-testid="teammate-description-save">
						{t("Save")}
					</button>
				)}
			</span>
			{save.isError && (
				<span className="error" role="alert">
					{t("It wasn't saved. Reload and try again.")}
				</span>
			)}
		</Setting>
	);
}

/** The teams the teammate takes work from, each with the stages it holds there, so its page leads back to its work. */
function TeammateTeams({ account }: { account: string }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const intake = useQuery({ queryKey: ["teammate-intake", account], queryFn: () => getIntake(account).catch(() => undefined) });
	const names = useQuery({ queryKey: ["intake-work-groups"], queryFn: intakeWorkGroups });
	const ids = intake.data?.work_groups ?? [];
	const lists = useQueries({ queries: ids.map((id) => ({ queryKey: ["work-group", id], queryFn: () => getWorkGroup(id), retry: false, staleTime: 60_000 })) });
	// What it holds now, on the teams the reader can see.
	const tasks = useQueries({ queries: ids.map((id) => ({ queryKey: ["items", "work-group", id, "all"], queryFn: () => listItems(`view=work_group&work_group=${id}`), retry: false, refetchInterval: 30_000 })) });
	const holds = tasks.flatMap((query) => (query.data ?? []).filter((item) => agentOn(item) === account));
	const work = useAgentWork(holds);
	if (ids.length === 0) return null;
	return (
		<div className="card" data-testid="teammate-teams">
			<h2>{t("Work groups")}</h2>
			<ul className="plain-list">
				{ids.map((id, i) => {
					const list = lists[i]?.data;
					const held = (list?.workflow?.stages ?? []).filter((stage) => stage.holders.includes(account));
					return (
						<li key={id}>
							<Link to={path(`work-groups/${id}`)}>{list?.name ?? names.data?.find((each) => each.id === id)?.name ?? t("A work group that's gone")}</Link>
							{held.length > 0 ? <span className="quiet"> · {t("Holds {stage}", { stage: held.map((stage) => stage.name).join(", ") })}</span> : <span className="quiet"> · {t("Takes work from it")}</span>}
						</li>
					);
				})}
			</ul>
			<h2>{t("What it holds now")}</h2>
			{holds.length === 0 ? (
				<p className="quiet">{t("Nothing: it's waiting for work.")}</p>
			) : (
				<ul className="agent-holds" aria-label={t("What it holds now")}>
					{holds.map((item) => {
						const state = work.get(item.id);
						return (
							<li key={item.id}>
								<Link to={path(`tasks/${item.id}`)}>{item.title}</Link>
								<StageChip item={item} withList />
								{state !== undefined && <AgentWorkBadge work={state} />}
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}

/** What woke an intake run: the event, who caused it, and how many agents passed the task on before it. */
function RunCause({ firing, nameOf }: { firing: Firing; nameOf(id: string): string }) {
	const { t } = useI18n();
	const kind = firing.event?.kind;
	if (kind === undefined) return null;
	return (
		<span className="quiet">
			{" · "}
			{runCause(kind, nameOf(firing.event?.actor ?? ""), t)}
			{(firing.hops ?? 0) > 0 && <> · {t("Hand-offs between agents before it: {count}", { count: firing.hops! })}</>}
		</span>
	);
}

/**
 * Who may send the teammate work besides its manager: anyone, or the members of shared lists, such as a team's list,
 * so its people and agent teammates pass work along without opening it to everyone. Saving keeps any units set
 * outside Workbench.
 */
function WhoMaySend({ account, onSaved }: { account: string; onSaved(): void }) {
	const { t } = useI18n();
	const client = useQueryClient();
	const intake = useQuery({ queryKey: ["teammate-intake", account], queryFn: () => getIntake(account).catch(() => undefined) });
	const lists = useQuery({ queryKey: ["intake-work-groups"], queryFn: intakeWorkGroups });
	const current: Intake = intake.data ?? { user_id: account, everyone: false, units: [], work_groups: [] };
	const save = useMutation({
		mutationFn: (next: Partial<Intake>) => putIntake({ ...current, ...next, user_id: account }),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["teammate-intake", account] });
			onSaved();
		},
	});
	const nameOf = (id: string) => lists.data?.find((l) => l.id === id)?.name ?? t("A work group that's gone");
	const addable = (lists.data ?? []).filter((l) => !l.archived && !current.work_groups.includes(l.id));
	return (
		<div className="card">
			<h2>{t("Who can send it work")}</h2>
			<label className="with-label permission">
				<input type="checkbox" checked={current.everyone} disabled={save.isPending || !intake.isFetched} onChange={(event) => save.mutate({ everyone: event.target.checked })} />
				<span>{t("Anyone in the organization")}</span>
			</label>
			{!current.everyone && (
				<div className="field">
					<span>{t("Members of these work groups")}</span>
					{current.work_groups.length > 0 && (
						<p>
							{current.work_groups.map((id) => (
								<span key={id} className="chip">
									{nameOf(id)}{" "}
									<button type="button" className="link" disabled={save.isPending} aria-label={t("Remove {name}", { name: nameOf(id) })} onClick={() => save.mutate({ work_groups: current.work_groups.filter((l) => l !== id) })}>
										×
									</button>
								</span>
							))}
						</p>
					)}
					{addable.length > 0 && (
						<select value="" disabled={save.isPending} aria-label={t("Add a work group")} onChange={(event) => event.target.value !== "" && save.mutate({ work_groups: [...current.work_groups, event.target.value] })}>
							<option value="">{t("Add a work group…")}</option>
							{addable.map((l) => (
								<option key={l.id} value={l.id}>
									{l.name}
								</option>
							))}
						</select>
					)}
					<span className="quiet">{t("Such as its work group: everyone on a work group, people and agent teammates, can pass work to each other.")}</span>
				</div>
			)}
			<p className="quiet">{t("Its manager can always give it work.")}</p>
			{save.isError && (
				<p className="error" role="alert">
					{t("It wasn't saved. Reload and try again.")}
				</p>
			)}
		</div>
	);
}

/**
 * An external teammate's runner: whether one is connected, the key it leases work with, and the command that starts
 * one. The runner calls out to this address, so it needs no open port. The key is shown once, when it's made. Making
 * a new one, or revoking it, cuts off the runner using the old one, so both ask first.
 */
/** Whether an external teammate has a runner connected, and how many when more than one. */
function RunnerPill({ count }: { count: number }) {
	const { t } = useI18n();
	if (count === 0) return <span className="pill warn">{t("No runner")}</span>;
	return <span className="pill" data-testid="runner-connected">{count === 1 ? t("Runner connected") : t("{count} runners connected", { count: String(count) })}</span>;
}

function RunnerCard({ automation }: { automation: string }) {
	const { t, dateTime } = useI18n();
	const { path } = useWorkspace();
	const client = useQueryClient();
	const [shown, setShown] = useState("");
	const [asking, setAsking] = useState<"" | "replace" | "revoke">("");
	const [copied, setCopied] = useState("");
	// Polled, so a runner shows up here within seconds of someone starting it, and leaves when it stops.
	const view = useQuery({ queryKey: ["teammate-firings", automation], queryFn: () => getIntakeAutomation(automation), refetchInterval: 5_000 });
	const key = view.data?.runner_key ?? null;
	const runners = view.data?.runners ?? [];
	const refresh = () => void client.invalidateQueries({ queryKey: ["teammate-firings", automation] });
	const make = useMutation({
		mutationFn: () => newRunnerKey(automation),
		onSuccess: (made) => {
			setShown(made.key);
			setAsking("");
			refresh();
		},
	});
	const archive = useMutation({
		mutationFn: (on: boolean) => updateIntakeAutomation(automation, { archive: on }),
		// The answer is the automation as saved, so the switch shows it at once.
		onSuccess: (saved) => {
			client.setQueryData(["teammate-firings", automation], (old: Awaited<ReturnType<typeof getIntakeAutomation>> | undefined) =>
				old === undefined ? old : { ...old, automation: saved },
			);
			refresh();
		},
	});
	const revoke = useMutation({
		mutationFn: () => revokeRunnerKey(automation),
		onSuccess: () => {
			setShown("");
			setAsking("");
			refresh();
		},
	});
	const copy = (what: string, text: string) => {
		void navigator.clipboard?.writeText(text).then(() => {
			setCopied(what);
			window.setTimeout(() => setCopied(""), 2000);
		});
	};
	const command = [`T10_RUNNER_KEY=${shown === "" ? "<runner key>" : shown} \\`, `T10_URL=${window.location.origin} \\`, "t10-runner -repo <your repository>"].join("\n");
	const waiting = (view.data?.firings ?? []).filter((firing) => firing.state === "claimed").length;
	return (
		<div className="card" data-testid="teammate-runner">
			<h2>{t("Runner")}</h2>
			<p className="quiet">
				{t("Its work is done outside t10, by t10-runner on a machine your team chooses, next to the code. The runner connects to t10 at this address, so it needs no open port. It leases each task with this key, works on it in its own git branch, and answers on the task.")}
			</p>
			<Setting title={t("Connection")}>
				{key?.connected === true ? <span className="pill">{t("Connected")}</span> : <span className="pill warn">{t("Not connected")}</span>}
			</Setting>
			{runners.length > 0 && (
				<ul className="plain-list" data-testid="runner-list">
					{runners.map((one) => (
						<li key={one.instance === "" ? "-" : one.instance} data-testid="runner-row">
							<div>
								<strong>{one.host === "" ? t("A runner") : one.host}</strong>
								{one.repo !== "" && <span className="quiet"> · {one.repo}</span>}
							</div>
							<div className="quiet">
								{[
									one.agent,
									one.version === "" ? t("an older version") : one.version,
									one.parallel > 1 ? t("{count} at once", { count: String(one.parallel) }) : "",
									t("connected since {when}", { when: dateTime(one.first_seen_at) }),
								]
									.filter((part) => part !== "")
									.join(" · ")}
							</div>
							<RunnerMachine runner={one} />
							<div className="quiet">
								{one.working.length === 0
									? t("Waiting for work")
									: one.working.map((ref, i) => {
											const item = workItemOf(ref);
											return (
												<span key={ref}>
													{i === 0 ? t("Working on") + " " : ", "}
													{item === undefined ? ref : <Link to={path(`tasks/${item}`)}>{t("a task")}</Link>}
												</span>
											);
										})}
							</div>
						</li>
					))}
				</ul>
			)}
			{key?.connected !== true && waiting > 0 && <p className="error">{t("Tasks waiting for a runner: {count}", { count: String(waiting) })}</p>}
			<Setting title={t("Runner key")}>
				{key === null ? (
					<span className="pill warn">{t("None")}</span>
				) : (
					<span className="quiet">
						{t("Made {when}", { when: dateTime(key.created_at) })}
						{" · "}
						{key.last_used_at === null ? t("not used yet") : t("last used {when}", { when: dateTime(key.last_used_at) })}
					</span>
				)}
			</Setting>
			{shown !== "" && (
				<div className="card warn" role="status">
					<p>{t("Copy the key now. It isn't shown again.")}</p>
					<code style={{ wordBreak: "break-all" }}>{shown}</code>
					<div className="row-actions">
						<button type="button" className="ghost small" onClick={() => copy("key", shown)}>
							<Copy size={13} aria-hidden="true" /> {copied === "key" ? t("Copied") : t("Copy")}
						</button>
					</div>
				</div>
			)}
			<div className="row-actions">
				<button type="button" className="ghost small" disabled={make.isPending} onClick={() => (key === null ? make.mutate() : setAsking("replace"))}>
					<KeyRound size={13} aria-hidden="true" /> {key === null ? t("Make a runner key") : t("Replace the key")}
				</button>
				{key !== null && (
					<button type="button" className="ghost small danger" disabled={revoke.isPending} onClick={() => setAsking("revoke")}>
						{t("Revoke the key")}
					</button>
				)}
			</div>
			{view.data?.archive_available === true && (
				<Setting title={t("Keep conversations in t10")}>
					<label className="row" data-testid="runner-archive">
						<input
							type="checkbox"
							role="switch"
							checked={archive.isPending ? archive.variables : view.data.automation.archive === true}
							disabled={archive.isPending}
							onChange={(event) => archive.mutate(event.target.checked)}
						/>
						<span className="quiet">
							{t(
								"The runner sends what was said to t10's session archive: the task, the agent's answers and the names of the tools it used. Never tool results, command output or its thinking. Admins can export and delete them like any conversation. A deleted conversation is removed from the runner's machine when it next works, within 30 days.",
							)}
						</span>
					</label>
					{archive.isError && <p className="error">{t("The setting couldn't be saved. Try again.")}</p>}
				</Setting>
			)}
			<p className="quiet">{t("Start a runner with:")}</p>
			<pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{command}</pre>
			<div className="row-actions">
				<button type="button" className="ghost small" onClick={() => copy("command", command)}>
					<Copy size={13} aria-hidden="true" /> {copied === "command" ? t("Copied") : t("Copy the command")}
				</button>
			</div>
			<p className="quiet">
				{t("By default the agent may only edit files, commit, push its own branch and open a pull request. Add your build and test commands with -allow, such as -allow 'Bash(npm test:*)'.")}
			</p>
			<p className="quiet">{t("Run it where it can reach your repository and nothing it shouldn't. Pull requests it opens still need your team's review.")}</p>
			{asking !== "" && (
				<Dialog label={asking === "replace" ? t("Replace the runner key?") : t("Revoke the runner key?")} onClose={() => setAsking("")}>
					<h2>{asking === "replace" ? t("Replace the runner key?") : t("Revoke the runner key?")}</h2>
					<p>
						{asking === "replace"
							? t("The runner using the current key stops getting work. Start it again with the new key.")
							: t("The runner using it stops getting work, and the teammate's tasks wait until you make a new key.")}
					</p>
					{key?.connected === true && <p className="error">{t("A runner is connected now. A task it's working on is stopped.")}</p>}
					<div className="dialog-actions">
						<button type="button" onClick={() => setAsking("")}>
							{t("Cancel")}
						</button>
						{asking === "replace" ? (
							<button type="button" className="primary" disabled={make.isPending} onClick={() => make.mutate()}>
								{t("Replace the key")}
							</button>
						) : (
							<button type="button" className="primary danger" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
								{t("Revoke the key")}
							</button>
						)}
					</div>
				</Dialog>
			)}
		</div>
	);
}
