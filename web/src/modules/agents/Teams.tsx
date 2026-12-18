import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, Bot, Check, Cloud, Copy, KeyRound, Laptop, Loader2, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMemberName } from "../../admin/members.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Avatar, Dialog } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { type Stage, type WorkGroup } from "../collab/api.ts";
import { PersonPicker } from "../collab/PersonPicker.tsx";
import { FlowDiagram, flowOf } from "../collab/WorkflowFlow.tsx";
import { getAgentSettings } from "./api.ts";
import { connectedRunners, type Teammate } from "./teammates.ts";
import { defaultAgent, finishPlan, isComplete, makeRunnerKeys, makeTeam, missingParts, needsRepository, type RolePlan, runnerScript, stagesOf, TEMPLATES, type TeamPlan, type TemplateId, templateOf, workflowOf } from "./teams.ts";
import "./teams.css";

const ref = () => `team_${crypto.randomUUID().replaceAll("-", "")}`;

type Step = "team" | "teammates" | "review" | "runners";

/**
 * New work group, in steps: the team (template, name, lead and people), its agent teammates (each one's name and where it
 * works), and a review of what Create makes. A team with teammates that work beside the code then connects their runners,
 * since until a runner is connected their stages' tasks wait.
 */
export function NewTeamDialog({ list, onClose }: { list?: WorkGroup; onClose(): void }) {
	const { t, language, describe } = useI18n();
	const { tenant, path, me } = useWorkspace();
	const navigate = useNavigate();
	const client = useQueryClient();
	const nameOf = useMemberName();
	const settings = useQuery({ queryKey: ["agent-settings"], queryFn: getAgentSettings });
	const choices = (settings.data?.agents ?? []).filter((agent) => agent.enabled && agent.teammates !== false);
	const [template, setTemplate] = useState<TemplateId>("software");
	const [name, setName] = useState(list?.name ?? "");
	const [lead, setLead] = useState(me.user_id);
	const [people, setPeople] = useState<string[]>([]);
	// Agents run every stage unless the admin wants a person to approve before merge.
	const [approve, setApprove] = useState(false);
	// A role's agent is "" until the admin picks one, which means the one that fits it: see defaultAgent.
	const rolesFor = (id: TemplateId): RolePlan[] =>
		templateOf(id).roles.map((role) => ({ key: role.key, name: role.name[language], agent: "", external: false, instructions: role.instructions[language] }));
	const [roles, setRoles] = useState<RolePlan[]>(() => rolesFor("software"));
	const [step, setStep] = useState<Step>("team");
	const [progress, setProgress] = useState("");
	// The work group once it's made, so a failure later on links to it to finish.
	const [madeList, setMadeList] = useState<string | undefined>(list?.id);
	const [made, setMade] = useState<{ list: WorkGroup; teammates: Record<string, Teammate> } | undefined>(undefined);
	const chosen = template === undefined ? undefined : templateOf(template);
	const roleOf = (key: string) => chosen?.roles.find((each) => each.key === key);
	const agentOf = (role: RolePlan) => choices.find((choice) => choice.name === (role.agent === "" ? defaultAgent(choices, roleOf(role.key)) : role.agent));
	const planned = roles.map((role) => {
		const agent = agentOf(role);
		return { ...role, agent: agent?.name ?? "", external: agent?.external === true };
	});
	const steps: Step[] = roles.length > 0 ? ["team", "teammates", "review"] : ["team", "review"];
	const pick = (id: TemplateId) => {
		setTemplate(id);
		setRoles(rolesFor(id));
	};
	const setRole = (at: number, patch: Partial<RolePlan>) => setRoles(roles.map((role, i) => (i === at ? { ...role, ...patch } : role)));
	const open = (team: WorkGroup) => {
		onClose();
		navigate(path(`work-groups/${team.id}`));
	};
	const create = useMutation({
		mutationFn: () => {
			const plan: TeamPlan = { ref: ref(), template, language, name: name.trim(), lead, people, roles: planned, approve, ...(list === undefined ? {} : { list: list.id }) };
			return makeTeam(tenant, plan, setProgress, setMadeList);
		},
		onSuccess: (team) => {
			void client.invalidateQueries({ queryKey: ["teammates"] });
			void client.invalidateQueries({ queryKey: ["connected-runners"] });
			void client.invalidateQueries({ queryKey: ["work-groups"] });
			void client.invalidateQueries({ queryKey: ["work-group", team.list.id] });
			if (planned.some((role) => role.external)) {
				setMade(team);
				setStep("runners");
			} else open(team.list);
		},
	});
	const teamReady = name.trim() !== "" && lead !== "";
	const teammatesReady = planned.every((role) => role.name.trim() !== "" && role.agent !== "");
	const ready = teamReady && teammatesReady && !create.isPending;
	const failedList = create.isError ? madeList : undefined;
	const at = steps.indexOf(step);
	const next = steps[at + 1];
	const back = steps[at - 1];
	const canNext = step === "team" ? teamReady : step === "teammates" ? teammatesReady : false;
	const external = planned.filter((role) => role.external);

	if (step === "runners" && made !== undefined) {
		const teammates = external.flatMap((role) => (made.teammates[role.key] === undefined ? [] : [made.teammates[role.key] as Teammate]));
		return (
			<Dialog label={t("Connect runners")} onClose={() => open(made.list)} className="dialog team-wizard">
				<ConnectRunners team={made.list} teammates={teammates} onDone={() => open(made.list)} />
			</Dialog>
		);
	}

	return (
		<Dialog label={t("New work group")} onClose={onClose} className="dialog team-wizard">
			<header className="team-wizard-head">
				<h2>{list === undefined ? t("New work group") : t("Set up {name} as a work group", { name: list.name })}</h2>
				<ol className="team-steps" aria-label={t("Steps")}>
					{steps.map((each, i) => (
						<li key={each} className={i < at ? "done" : i === at ? "current" : ""} aria-current={i === at ? "step" : undefined}>
							<span className="team-step-dot" aria-hidden="true">
								{i < at ? <Check size={11} /> : i + 1}
							</span>
							{t(STEP_LABELS[each])}
						</li>
					))}
					{external.length > 0 && (
						<li>
							<span className="team-step-dot" aria-hidden="true">
								{steps.length + 1}
							</span>
							{t(STEP_LABELS.runners)}
						</li>
					)}
				</ol>
			</header>
			<div className="team-wizard-body">
				{step === "team" && (
					<>
						<div className="field">
							<span id="team-template">{t("Start from")}</span>
							<div className="team-templates" role="radiogroup" aria-labelledby="team-template">
								{TEMPLATES.map((each) => (
									<button key={each.id} type="button" role="radio" aria-checked={template === each.id} className={`team-template${template === each.id ? " selected" : ""}`} onClick={() => pick(each.id)}>
										<strong>{each.label[language]}</strong>
										<span>{each.description[language]}</span>
										{each.stages.length > 0 && (
											<span className="team-template-route" aria-hidden="true">
												{stagesOf(each, each.id === template && approve).map((stage, i) => (
													<span key={stage.id}>
														{i > 0 && <ArrowRight size={11} />}
														<b>{stage.name[language]}</b>
													</span>
												))}
											</span>
										)}
									</button>
								))}
							</div>
						</div>
						{chosen?.approval !== undefined && (
							<label className="with-label">
								<input type="checkbox" checked={approve} onChange={(event) => setApprove(event.target.checked)} />
								<span>
									{t("A person approves before merge")}
									<span className="quiet"> · {t("The lead approves last, in place of the reviewer merging. Off, agents run every stage.")}</span>
								</span>
							</label>
						)}
						<label className="field">
							<span>{t("Work group name")}</span>
							<input value={name} maxLength={200} disabled={list !== undefined} placeholder={t("Such as Payments")} onChange={(event) => setName(event.target.value)} />
						</label>
						<div className="team-pair">
							<div className="field">
								<span>{t("Lead")}</span>
								{lead === "" ? (
									<PersonPicker label={t("Lead")} placeholder={t("Find a person")} exclude={[]} onPick={setLead} />
								) : (
									<span className="team-chips">
										<span className="chip">
											<Avatar name={nameOf(lead)} size={18} /> {nameOf(lead)}
										</span>
										<button type="button" className="link" onClick={() => setLead("")}>
											{t("Change")}
										</button>
									</span>
								)}
								<span className="quiet">{approve ? t("Owns the work group, approves at the last stage, and gets what nobody else can take.") : t("Owns the work group, and gets what nobody else can take.")}</span>
							</div>
							<div className="field">
								<span>{t("People")}</span>
								{people.length > 0 && (
									<span className="team-chips">
										{people.map((person) => (
											<span key={person} className="chip">
												<Avatar name={nameOf(person)} size={18} /> {nameOf(person)}
												<button type="button" className="icon-button" aria-label={t("Remove {name}", { name: nameOf(person) })} onClick={() => setPeople(people.filter((each) => each !== person))}>
													<X size={12} aria-hidden="true" />
												</button>
											</span>
										))}
									</span>
								)}
								<PersonPicker label={t("Add a person")} placeholder={t("Find a person")} exclude={[lead, ...people]} onPick={(person) => setPeople([...people, person])} />
								<span className="quiet">{t("Optional. People who work on the work group's tasks. Agent teammates come next.")}</span>
							</div>
						</div>
					</>
				)}
				{step === "teammates" && (
					<>
						<p className="quiet">{t("Each agent teammate holds a stage of the workflow. Where it works decides what it can do.")}</p>
						{settings.isSuccess && choices.length === 0 && <p className="error">{t("This tenant has no agent that can be a teammate. Turn one on under Agents.")}</p>}
						{planned.map((role, i) => {
							const template = roleOf(role.key);
							const agent = agentOf(roles[i] as RolePlan);
							const stages = (chosen === undefined ? [] : stagesOf(chosen, approve)).filter((stage) => stage.holder === role.key).map((stage) => stage.name[language]);
							return (
								<fieldset key={role.key} className="team-role" data-testid={`team-role-${role.key}`}>
									<legend className="sr-only">{template?.name[language]}</legend>
									<div className="team-role-head">
										<span className="team-role-icon" aria-hidden="true">
											<Bot size={16} />
										</span>
										<label className="team-role-name">
											<span className="sr-only">{t("Name of the {role}", { role: template?.name[language] ?? "" })}</span>
											<input value={role.name} maxLength={100} aria-label={t("Teammate's name")} onChange={(event) => setRole(i, { name: event.target.value })} />
										</label>
										{stages.length > 0 && <span className="quiet">{t("Holds {stages}", { stages: stages.join(", ") })}</span>}
										{role.key === "coordinator" && <span className="quiet">{t("Leads the workflow; {person} gets a task when its budget is spent", { person: nameOf(lead) })}</span>}
									</div>
									<div className="team-where" role="radiogroup" aria-label={t("Where {name} works", { name: role.name || (template?.name[language] ?? "") })}>
										{choices.map((choice) => (
											<button
												key={choice.name}
												type="button"
												role="radio"
												aria-checked={agent?.name === choice.name}
												className={`team-where-option${agent?.name === choice.name ? " selected" : ""}`}
												onClick={() => setRole(i, { agent: choice.name })}
											>
												<span className="team-where-title">
													{choice.external === true ? <Laptop size={14} aria-hidden="true" /> : <Cloud size={14} aria-hidden="true" />}
													<strong>{choice.title ?? choice.name}</strong>
												</span>
												<span>{choice.external === true ? t("Beside your code, through a runner you start. Changes code, runs tests, opens pull requests.") : t("In t10. Answers and coordinates on tasks; can't reach your code.")}</span>
											</button>
										))}
									</div>
									{needsRepository(template, agent) && (
										<p className="team-role-warn" role="note">
											<AlertTriangle size={13} aria-hidden="true" />
											{t("Its instructions work in your repository, which an agent in t10 can't reach. Pick one beside your code, or change the instructions.")}
										</p>
									)}
									<details className="team-role-instructions">
										<summary>{t("Instructions")}</summary>
										<textarea rows={5} aria-label={t("Instructions for {name}", { name: role.name })} value={role.instructions} onChange={(event) => setRole(i, { instructions: event.target.value })} />
									</details>
								</fieldset>
							);
						})}
					</>
				)}
				{step === "review" && (
					<>
						{chosen !== undefined && chosen.stages.length > 0 && (
							<div className="team-review-flow">
								<FlowDiagram
									compact
									stages={flowOf(workflowOf(chosen, language, Object.fromEntries(planned.map((role) => [role.key, `role:${role.key}`])), lead, approve).stages as Stage[])}
									autoStart
									nameOf={(holder) => (holder.startsWith("role:") ? planned.find((role) => `role:${role.key}` === holder)?.name : undefined)}
								/>
							</div>
						)}
						<h3>{t("Create makes")}</h3>
						<ul className="team-makes">
							<li>
								<Check size={14} aria-hidden="true" />
								<span>
									{list === undefined ? t("The work group {name}", { name: name.trim() }) : t("The work group on {name}", { name: name.trim() })} ·{" "}
									<span className="quiet">{people.length === 0 ? t("{lead} leads", { lead: nameOf(lead) }) : t("{lead} leads, with {names}", { lead: nameOf(lead), names: people.map(nameOf).join(", ") })}</span>
								</span>
							</li>
							{planned.map((role) => (
								<li key={role.key}>
									<Bot size={14} aria-hidden="true" />
									<span>
										{role.name} · <span className="quiet">{role.external ? t("{agent}, beside your code", { agent: agentOf(role)?.title ?? role.agent }) : t("{agent}, in t10", { agent: agentOf(role)?.title ?? role.agent })}</span>
									</span>
								</li>
							))}
							{chosen !== undefined && chosen.stages.length > 0 && (
								<li>
									<Check size={14} aria-hidden="true" />
									{planned.some((role) => role.key === "coordinator") ? (
										<span data-testid="team-review-coordinator">
											{t("The workflow, led by {coordinator} with {person} to escalate to, and new tasks starting at {stage}", {
												coordinator: planned.find((role) => role.key === "coordinator")?.name ?? "",
												person: nameOf(lead),
												stage: chosen.stages[0]?.name[language] ?? "",
											})}
										</span>
									) : (
										<span>{t("The workflow, with new tasks starting at {stage}", { stage: chosen.stages[0]?.name[language] ?? "" })}</span>
									)}
								</li>
							)}
							{chosen !== undefined && chosen.charter[language] !== "" && (
								<li>
									<Check size={14} aria-hidden="true" />
									<span>{t("The charter, which you can edit on the work group")}</span>
								</li>
							)}
						</ul>
						{external.length > 0 && (
							<p className="team-next" role="note">
								<Laptop size={14} aria-hidden="true" />
								<span>{t("Next you connect runners for {names}. Until each has one, tasks at its stage wait.", { names: external.map((role) => role.name).join(", ") })}</span>
							</p>
						)}
						{create.isPending && <p role="status">{t("Making the work group: {step}", { step: t(STEPS[progress.split(":")[0] ?? ""] ?? "starting") })}</p>}
						{create.isError && (
							<p className="error" role="alert">
								{t("The work group was made in part: {error}", { error: describe(create.error) })}{" "}
								{failedList !== undefined && <Link to={path(`work-groups/${failedList}`)}>{t("Open the work group to finish setup")}</Link>}
							</p>
						)}
					</>
				)}
			</div>
			<div className="dialog-actions team-wizard-actions">
				{back === undefined ? (
					<button type="button" onClick={onClose}>
						{t("Cancel")}
					</button>
				) : (
					<button type="button" disabled={create.isPending} onClick={() => setStep(back)}>
						<ArrowLeft size={14} aria-hidden="true" /> {t("Back")}
					</button>
				)}
				{next !== undefined ? (
					<button type="button" className="primary" disabled={!canNext} onClick={() => setStep(next)}>
						{t("Next")} <ArrowRight size={14} aria-hidden="true" />
					</button>
				) : (
					<button type="button" className="primary" disabled={!ready} onClick={() => create.mutate()}>
						{list === undefined ? t("Create work group") : t("Finish setup")}
					</button>
				)}
			</div>
		</Dialog>
	);
}

const STEP_LABELS: Record<Step, string> = { team: "Work group", teammates: "Teammates", review: "Review", runners: "Runners" };

/**
 * After New work group: a runner key for each teammate that works beside the code, and one script that starts all their runners
 * on one machine, each in its own clone. Each teammate's row turns connected when its runner calls in.
 */
function ConnectRunners({ team, teammates, onDone }: { team: WorkGroup; teammates: Teammate[]; onDone(): void }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const [repository, setRepository] = useState("");
	const [copied, setCopied] = useState(false);
	const keys = useMutation({ mutationFn: () => makeRunnerKeys(teammates) });
	const runners = useQuery({ queryKey: ["connected-runners"], queryFn: connectedRunners, refetchInterval: 5_000 });
	const connected = (account: string) => (runners.data?.[account] ?? 0) > 0;
	const all = teammates.length > 0 && teammates.every((one) => connected(one.account));
	const script = runnerScript(
		window.location.origin,
		repository,
		teammates.map((one) => ({ name: one.title, key: keys.data?.[one.account] ?? "<runner key>" })),
	);
	const copy = () =>
		void navigator.clipboard?.writeText(script).then(() => {
			setCopied(true);
			window.setTimeout(() => setCopied(false), 2000);
		});
	return (
		<>
			<header className="team-wizard-head">
				<h2>{t("Connect runners")}</h2>
				<p className="quiet">
					{t("{team} is made. {names} work beside your code: each needs t10-runner running on a machine with your repository, git, gh signed in and Claude Code. Until then, their tasks wait.", {
						team: team.name,
						names: teammates.map((one) => one.title).join(", "),
					})}
				</p>
			</header>
			<div className="team-wizard-body">
				<ul className="team-runners" aria-label={t("Runners")}>
					{teammates.map((one) => (
						<li key={one.account}>
							<Bot size={14} aria-hidden="true" />
							<Link to={path(`teammates/${encodeURIComponent(one.id)}`)}>{one.title}</Link>
							<span className="spacer" />
							{connected(one.account) ? (
								<span className="pill" data-testid="runner-connected">
									<Check size={12} aria-hidden="true" /> {t("Connected")}
								</span>
							) : (
								<span className="pill warn">
									<Loader2 size={12} className={keys.isSuccess ? "spin" : undefined} aria-hidden="true" /> {keys.isSuccess ? t("Waiting for its runner") : t("No runner")}
								</span>
							)}
						</li>
					))}
				</ul>
				<label className="field">
					<span>{t("Repository")}</span>
					<input value={repository} placeholder="git@github.com:your-org/your-repo.git" onChange={(event) => setRepository(event.target.value)} />
					<span className="quiet">{t("Its clone URL. Each teammate gets its own clone, so their work meets on the item's branch at origin.")}</span>
				</label>
				{!keys.isSuccess ? (
					<div className="row-actions">
						<button type="button" className="primary" disabled={keys.isPending} onClick={() => keys.mutate()}>
							<KeyRound size={14} aria-hidden="true" /> {t("Make runner keys")}
						</button>
					</div>
				) : (
					<p className="banner card-banner" role="status">
						{t("Copy the script now: the keys in it aren't shown again. You can make new ones on each teammate's page.")}
					</p>
				)}
				{keys.isError && <p className="error" role="alert">{t("The keys weren't all made. Make them on each teammate's page.")}</p>}
				<div className="team-script">
					<pre aria-label={t("Script that starts the runners")}>{script}</pre>
					<button type="button" className="ghost small" disabled={!keys.isSuccess} onClick={copy}>
						<Copy size={13} aria-hidden="true" /> {copied ? t("Copied") : t("Copy the script")}
					</button>
				</div>
				<p className="quiet">
					{t("Run it in a folder on a machine that's always on. By default each agent may only edit files, commit, push its own branch and open a pull request: add your build and test commands with -allow, such as -allow 'Bash(npm test:*)'.")}
				</p>
			</div>
			<div className="dialog-actions team-wizard-actions">
				<button type="button" className={all ? "primary" : undefined} onClick={onDone}>
					{all ? t("Open the work group") : t("Do this later")}
				</button>
			</div>
		</>
	);
}

const STEPS: Record<string, string> = { list: "the work group", people: "its people", role: "a teammate", workflow: "the workflow", charter: "the charter" };

/**
 * On a work group made from a template, for a tenant admin: what New work group didn't make, read from collab's labels
 * (the work group's template and its members' team roles), with Finish setup, which makes only those, each missing role
 * with its template's defaults. Any admin, in any browser, sees the same. A work group with no template and no workflow
 * offers to set it up from one, which also makes only what's missing.
 */
export function TeamSetup({ list, onDone }: { list: WorkGroup; onDone(): void }) {
	const { t, language } = useI18n();
	const { tenant, isAdmin, me } = useWorkspace();
	const client = useQueryClient();
	const [choosing, setChoosing] = useState(false);
	const settings = useQuery({ queryKey: ["agent-settings"], queryFn: getAgentSettings, enabled: isAdmin && list.template !== undefined });
	const choices = (settings.data?.agents ?? []).filter((agent) => agent.enabled && agent.teammates !== false);
	const missing = missingParts(list, language);
	const finish = useMutation({
		mutationFn: () => {
			const plan = finishPlan(list, language, me.user_id, choices);
			if (plan === undefined) throw new Error("no template");
			return makeTeam(tenant, plan);
		},
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["teammates"] });
			onDone();
		},
	});
	if (!isAdmin) return null;
	if (list.template === undefined || list.template === "") {
		if (list.workflow !== undefined) return null;
		return (
			<p className="quiet">
				<button type="button" className="link" onClick={() => setChoosing(true)}>
					{t("Add roles and a workflow from a template…")}
				</button>
				{choosing && <NewTeamDialog list={list} onClose={() => setChoosing(false)} />}
			</p>
		);
	}
	if (isComplete(missing) && !finish.isPending) return null;
	const parts = [...missing.roles.map((role) => role.name[language]), ...(missing.workflow ? [t("the workflow")] : []), ...(missing.charter ? [t("the charter")] : [])];
	return (
		<div className="card warn" role="status" data-testid="team-setup">
			<p>{t("This work group's setup didn't finish. Missing: {parts}.", { parts: parts.join(", ") })}</p>
			{finish.isError && <p className="error">{t("Finishing failed again. Try once more, or check the teammates under Agents.")}</p>}
			<button type="button" className="primary small" disabled={finish.isPending || (missing.roles.length > 0 && !settings.isSuccess)} onClick={() => finish.mutate()}>
				{t("Finish setup")}
			</button>
		</div>
	);
}
