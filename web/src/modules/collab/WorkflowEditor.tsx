import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, ArrowRight, Bot, ChevronLeft, FastForward, FileQuestion, GitMerge, GitPullRequest, Flag, Plus, Route, Server, Settings2, ShieldCheck, Split, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Avatar, Empty, Menu, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { CODE_EVENTS, type CodeEvent, type Condition, getWorkGroup, removeWorkflow, setWorkflow, type Stage, type Way, type WorkGroup } from "./api.ts";
import { getIntake } from "../agents/teammates.ts";
import { clampAutonomy, DEFAULT_AUTONOMY, isAgent, leadProblems, MAX_AUTONOMY } from "./coordinator.ts";
import { codeEventProblems, conditionOutputs, gateProblems, MAX_APPROVALS, MIN_APPROVALS, PRIORITY, pruneConditions, separationStarves, valuesOf, valueText } from "./gates.ts";
import { type Crossing, crossings, stageStep, waysOf } from "./layout.ts";
import { draftOutputs, keyOf, MAX_OUTPUTS, type OutputDraft, type OutputKind, toStageOutputs } from "./outputs.ts";
import { useNoRunner } from "./runners.tsx";
import { usePeople } from "./usePeople.ts";
import { type EnvironmentClass, environmentClasses, unofferedClass } from "./environments.ts";
import { FlowDiagram, flowOfDrafts } from "./WorkflowFlow.tsx";

/** Whether a person who is a plain member must agree before moves give them tasks: owners and agents needn't. */
export const mustAgree = (list: WorkGroup, user: string) => {
	const member = list.members?.find((each) => each.user_id === user);
	return member !== undefined && member.role === "member" && !user.startsWith("acc_") && member.holds !== true;
};

type Draft = {
	id: string;
	name: string;
	holders: string[];
	on_changes: string;
	guide: string;
	skip_when: string;
	next: Way[];
	outputs: OutputDraft[];
	people_only: boolean;
	not_held_by: string[];
	/** 0 when one pass will do. */
	approvals: number;
	pass_if: Condition[];
	skip_by: "anyone" | "people";
	/** The work group's code host events that move a task at this stage. */
	code_events: CodeEvent[];
	/** The environment class its work runs in; empty for none. */
	environment: string;
};

const MAX_HOLDERS = 8;
const MAX_WAYS = 4;
const newKey = () => `new_${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;

/** A new stage is named here, as collab takes any stg_ ID, so a later new stage can already go back to it. */
const draftOf = (stage: Partial<Stage>): Draft => ({
	id: stage.id ?? `stg_${crypto.randomUUID().replaceAll("-", "")}`,
	name: stage.name ?? "",
	holders: stage.holders ?? (stage.holder === undefined || stage.holder === "" ? [] : [stage.holder]),
	on_changes: stage.on_changes ?? "",
	guide: stage.guide ?? "",
	skip_when: stage.skip_when ?? "",
	next: stage.next ?? [],
	outputs: draftOutputs(stage.outputs),
	people_only: stage.people_only ?? false,
	not_held_by: stage.not_held_by ?? [],
	approvals: stage.approvals ?? 0,
	pass_if: stage.pass_if ?? [],
	skip_by: stage.skip_by ?? "anyone",
	code_events: stage.code_events ?? [],
	environment: stage.environment ?? "",
});

/** A condition's output field with its key as saved: a new output's key is made from its title only on save. */
const rekey = (condition: Condition, keys: Map<string, string>): Condition => {
	const key = condition.field.startsWith("output.") ? keys.get(condition.field.slice("output.".length)) : undefined;
	return key === undefined ? condition : { ...condition, field: `output.${key}` };
};

const output = (title: string, kind: OutputKind, required: boolean, options = ""): OutputDraft => ({ key: newKey(), title, kind, options, required });

/** A new output's key comes from its title when saved; a saved one keeps its key, which passes already hold. */
const keyed = (outputs: OutputDraft[]): OutputDraft[] => {
	const taken: string[] = outputs.filter((each) => !each.key.startsWith("new_")).map((each) => each.key);
	return outputs.map((each) => {
		if (!each.key.startsWith("new_")) return each;
		const key = keyOf(each.title, taken);
		taken.push(key);
		return { ...each, key };
	});
};

const KINDS: { kind: OutputKind; label: string }[] = [
	{ kind: "string", label: "Text" },
	{ kind: "choice", label: "One of" },
	{ kind: "number", label: "Number" },
	{ kind: "boolean", label: "Yes or no" },
	{ kind: "link", label: "Link" },
];

/** The workflow editor's own page, for a work group's owners: back to the work group's workflow when done. */
export function WorkflowEditPage() {
	const { id = "" } = useParams();
	const { t } = useI18n();
	const { path, me } = useWorkspace();
	const navigate = useNavigate();
	const client = useQueryClient();
	const list = useQuery({ queryKey: ["work-group", id], queryFn: () => getWorkGroup(id), retry: false });
	const back = path(`work-groups/${id}?view=workflow`);
	if (list.error instanceof ApiError && list.error.status === 404) {
		return (
			<div className="page">
				<Empty icon={FileQuestion} title={t("This work group is gone, or you no longer have access")} />
			</div>
		);
	}
	if (list.data === undefined) return <div className="page" />;
	if (list.data.members?.find((member) => member.user_id === me.user_id)?.role !== "owner") {
		return (
			<div className="page">
				<Link className="crumb" to={back}>
					<ChevronLeft size={16} aria-hidden="true" />
					{list.data.name}
				</Link>
				<Empty icon={FileQuestion} title={t("Only a work group's owners change its workflow")} />
			</div>
		);
	}
	return (
		<WorkflowEditor
			// A fresh editor per saved version, so a save elsewhere isn't mixed into this draft.
			key={list.data.workflow?.version ?? 0}
			list={list.data}
			back={back}
			onClose={() => navigate(back)}
			onSaved={() => {
				void client.invalidateQueries({ queryKey: ["work-group", id] });
				void client.invalidateQueries({ queryKey: ["work-groups"] });
			}}
		/>
	);
}

/**
 * The workflow editor, on its own page: the flow on a canvas above, where a stage is picked, dragged to a new place or added
 * between two, and the picked stage's settings below. The start holds the workflow's own settings.
 */
export function WorkflowEditor({ list, back, onClose, onSaved }: { list: WorkGroup; back: string; onClose(): void; onSaved(): void }) {
	const { t, describe } = useI18n();
	const { confirm } = useFeedback();
	const { me } = useWorkspace();
	const noRunner = useNoRunner();
	const { name } = usePeople();
	const members = list.members ?? [];
	const agents = members.filter((member) => member.user_id.startsWith("acc_"));
	const owners = members.filter((member) => !member.user_id.startsWith("acc_") && member.role === "owner");
	const current = list.workflow;
	const [stages, setStages] = useState<Draft[]>(() => (current?.stages ?? []).map(draftOf));
	const [rounds, setRounds] = useState(current?.rounds ?? 3);
	const [lead, setLead] = useState(current?.lead ?? (owners.some((owner) => owner.user_id === me.user_id) ? me.user_id : (owners[0]?.user_id ?? "")));
	// An agent lead, the coordinator, names a person to escalate to and its budget per task.
	const [escalateTo, setEscalateTo] = useState(current?.escalate_to ?? (owners.some((owner) => owner.user_id === me.user_id) ? me.user_id : (owners[0]?.user_id ?? "")));
	const [autonomy, setAutonomy] = useState(current?.autonomy ?? DEFAULT_AUTONOMY);
	// Who may send an agent lead work, read when this admin may read it; collab checks it at the save either way.
	const classes = useQuery({ queryKey: ["environment-classes"], queryFn: environmentClasses, retry: false, staleTime: 60_000 });
	const intake = useQuery({ queryKey: ["intake", lead], queryFn: () => getIntake(lead), enabled: isAgent(lead), retry: false, staleTime: 60_000 });
	// A list with a route rarely wants tasks claimed outside it, so a new workflow starts each new task.
	const [autoStart, setAutoStart] = useState(current?.auto_start ?? true);
	const [selected, setSelected] = useState<string>(() => stages[0]?.id ?? "settings");
	const leading = isAgent(lead) ? { escalateTo, autonomy } : {};
	const [initial] = useState(() => JSON.stringify({ stages, rounds, lead, autoStart, leading }));
	const dirty = JSON.stringify({ stages, rounds, lead, autoStart, leading }) !== initial;

	const change = (id: string, patch: Partial<Draft>) => setStages((all) => all.map((stage) => (stage.id === id ? { ...stage, ...patch } : stage)));
	// A way back must point to a stage before, so a new order drops any that no longer does; and nothing passes over the first stage.
	const tidy = (next: Draft[]) =>
		next.map((stage, index) => ({
			...stage,
			on_changes: stage.on_changes !== "" && !next.slice(0, index).some((earlier) => earlier.id === stage.on_changes) ? "" : stage.on_changes,
			skip_when: index === 0 ? "" : stage.skip_when,
			not_held_by: stage.not_held_by.filter((id) => next.slice(0, index).some((earlier) => earlier.id === id)),
			// Ways only go forward, so a new order drops any to a stage that's now before this one.
			next: stage.next.filter((way) => next.slice(index + 1).some((later) => later.id === way.stage)),
		}));
	const move = (from: number, to: number) => {
		if (to < 0 || to >= stages.length) return;
		const next = [...stages];
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved as Draft);
		setStages(tidy(next));
	};
	const insert = (at: number) => {
		const stage = draftOf({});
		const next = [...stages];
		next.splice(at, 0, stage);
		setStages(tidy(next));
		setSelected(stage.id);
	};
	const remove = (id: string) => {
		const index = stages.findIndex((stage) => stage.id === id);
		const next = stages
			.filter((stage) => stage.id !== id)
			.map((stage) => ({ ...stage, on_changes: stage.on_changes === id ? "" : stage.on_changes, next: stage.next.filter((way) => way.stage !== id), not_held_by: stage.not_held_by.filter((each) => each !== id) }));
		setStages(tidy(next));
		setSelected(next[Math.max(0, index - 1)]?.id ?? "settings");
	};

	const templates = [
		{
			id: "delivery",
			title: t("Build, review, test, approve"),
			about: t("For software: agents build, review and test, and the lead approves. Each stage says what it hands on."),
			make: () => {
				// Build and Test pass only on passed tests, and Review is kept apart from whoever built.
				const passed = (each: OutputDraft) => [{ field: `output.${each.key}`, in: ["passed"] }];
				const buildTests = output(t("Tests"), "choice", true, "passed, failed");
				const testResult = output(t("Test result"), "choice", true, "passed, failed");
				const build = { ...draftOf({ name: t("Build"), holder: agents[0]?.user_id ?? me.user_id, guide: t("Make the change with tests, and open a pull request on the item's branch.") }), outputs: [output(t("Pull request"), "link", true), buildTests], pass_if: passed(buildTests) };
				const review = { ...draftOf({ name: t("Review"), holder: agents[1]?.user_id ?? agents[0]?.user_id ?? me.user_id, guide: t("Review the pull request. Pass with your findings, or send it back with what to fix.") }), on_changes: build.id, not_held_by: [build.id], outputs: [output(t("Findings"), "string", true)] };
				const test = { ...draftOf({ name: t("Test"), holder: agents[2]?.user_id ?? agents[1]?.user_id ?? me.user_id, guide: t("Run the full and end-to-end tests on the branch.") }), on_changes: build.id, skip_when: t("Only docs changed"), outputs: [testResult, output(t("Summary"), "string", false)], pass_if: passed(testResult) };
				const approve = draftOf({ name: t("Approve"), holder: lead || me.user_id, guide: t("Check what each stage handed on, then merge the pull request and pass.") });
				return [build, review, test, approve];
			},
		},
		{
			id: "approval",
			title: t("Do, then approve"),
			about: t("One person or agent does the work, and the lead approves it or sends it back."),
			make: () => {
				const work = draftOf({ name: t("Do"), holder: agents[0]?.user_id ?? me.user_id });
				return [work, { ...draftOf({ name: t("Approve"), holder: lead || me.user_id }), on_changes: work.id }];
			},
		},
		{ id: "blank", title: t("Start blank"), about: t("One empty stage to build from."), make: () => [draftOf({})] },
	];
	const applyTemplate = (make: () => Draft[]) => {
		const made = make();
		setStages(made);
		setSelected(made[0]?.id ?? "settings");
	};

	const problems = useMemo(() => {
		const found: Record<string, string[]> = {};
		for (const stage of stages) {
			const own: string[] = [];
			if (stage.name.trim() === "") own.push(t("Give it a name"));
			if (stage.holders.length === 0) own.push(t("Choose who holds it"));
			for (const each of stage.outputs) if (each.kind === "choice" && each.title.trim() !== "" && each.options.split(/[,，]/).every((option) => option.trim() === "")) own.push(t("{output} needs its values", { output: each.title.trim() }));
			own.push(...gateProblems(stage, t, name));
			own.push(...codeEventProblems(stage, t));
			if (unofferedClass(stage.environment, classes.data)) own.push(t("This deployment doesn't offer the environment {class}", { class: stage.environment }));
			if (own.length > 0) found[stage.id] = own;
		}
		// The ways collab refuses: each to a later stage, a when on each of several, none after the last, and every stage reached.
		const reached = new Set<string>(stages[0] === undefined ? [] : [stages[0].id]);
		stages.forEach((stage, index) => {
			const own: string[] = [];
			if (index === stages.length - 1 && stage.next.length > 0) own.push(t("The last stage goes on to done"));
			if (stage.next.some((way) => stages.findIndex((other) => other.id === way.stage) <= index)) own.push(t("A way goes only to a later stage"));
			if (stage.next.length > 1 && !stage.next.some((way) => way.if !== undefined) && stage.next.some((way) => (way.when ?? "").trim() === "")) own.push(t("Say when to take each way"));
			if (new Set(stage.next.map((way) => way.stage)).size < stage.next.length) own.push(t("Two ways go to the same stage"));
			if (!reached.has(stage.id)) own.push(t("Nothing passes to this stage"));
			else for (const way of waysOf(stages, index)) reached.add(way.stage);
			if (own.length > 0) found[stage.id] = [...(found[stage.id] ?? []), ...own];
		});
		if (lead === "") found.settings = [t("Choose a lead")];
		const leadOwn = leadProblems(lead, escalateTo, intake.data, list.id).map((problem) =>
			problem === "escalate_to" ? t("Choose a person to escalate to") : t("{agent} doesn't take work from this work group: open it to the work group under Agent teammates", { agent: name(lead) }),
		);
		if (leadOwn.length > 0) found.settings = [...(found.settings ?? []), ...leadOwn];
		return found;
	}, [stages, lead, escalateTo, intake.data, list.id, t, name, classes.data]);
	const attention = Object.values(problems).flat().length;
	const crossed = useMemo(() => crossings(stages), [stages]);
	const toCheck = Object.keys(crossed).length;

	const save = useMutation({
		mutationFn: () =>
			setWorkflow(list.id, {
				rounds,
				lead,
				...(isAgent(lead) ? { escalate_to: escalateTo, autonomy } : {}),
				auto_start: autoStart,
				stages: stages.map((stage) => {
					const named = keyed(stage.outputs);
					const outputs = toStageOutputs(named);
					const keys = new Map(stage.outputs.map((each, at) => [each.key, named[at]?.key ?? each.key]));
					return {
						id: stage.id,
						name: stage.name.trim(),
						holders: stage.holders,
						...(stage.on_changes === "" ? {} : { on_changes: stage.on_changes }),
						...(stage.guide.trim() === "" ? {} : { guide: stage.guide.trim() }),
						...(stage.skip_when.trim() === "" ? {} : { skip_when: stage.skip_when.trim() }),
						...(stage.next.length === 0 ? {} : { next: stage.next.map((way) => ({ stage: way.stage, ...((way.when ?? "").trim() === "" ? {} : { when: (way.when ?? "").trim() }), ...(way.if === undefined ? {} : { if: rekey(way.if, keys) }) })) }),
						...(outputs === undefined ? {} : { outputs }),
						...(stage.people_only ? { people_only: true } : {}),
						...(stage.not_held_by.length === 0 ? {} : { not_held_by: stage.not_held_by }),
						...(stage.people_only && stage.approvals >= MIN_APPROVALS ? { approvals: stage.approvals } : {}),
						...(stage.pass_if.length === 0 ? {} : { pass_if: stage.pass_if.map((condition) => rekey(condition, keys)) }),
						skip_by: stage.skip_when.trim() === "" ? ("anyone" as const) : stage.skip_by,
						...(stage.code_events.length === 0 ? {} : { code_events: CODE_EVENTS.filter((each) => stage.code_events.includes(each)) }),
						...(stage.environment === "" ? {} : { environment: stage.environment }),
					};
				}),
			}),
		onSuccess: () => {
			onSaved();
			onClose();
		},
	});
	const end = useMutation({
		mutationFn: () => removeWorkflow(list.id),
		onSuccess: () => {
			onSaved();
			onClose();
		},
	});
	const askRemove = async () => {
		if (await confirm({ title: t("Remove this workflow?"), body: t("Its tasks stay with whoever holds them now."), action: t("Remove"), danger: true })) end.mutate();
	};
	const askClose = async () => {
		if (!dirty || (await confirm({ title: t("Discard your changes?"), body: t("The workflow stays as it was."), action: t("Discard"), danger: true }))) onClose();
	};
	// Leaving the page with unsaved changes asks first, as closing it does.
	useEffect(() => {
		if (!dirty || save.isSuccess) return;
		const ask = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener("beforeunload", ask);
		return () => window.removeEventListener("beforeunload", ask);
	}, [dirty, save.isSuccess]);
	const error = save.error ?? end.error;
	const index = stages.findIndex((stage) => stage.id === selected);
	const stage = stages[index];

	return (
		<div className="page wf-editor wf-page" role="region" aria-label={t("Workflow")}>
			<header className="wf-head">
				<Link
					className="crumb"
					to={back}
					onClick={(event) => {
						event.preventDefault();
						void askClose();
					}}
				>
					<ChevronLeft size={16} aria-hidden="true" />
					{list.name}
				</Link>
				<h2>
					<Route size={17} aria-hidden="true" />
					{t("Workflow")}
				</h2>
				<span className="spacer" />
				{stages.length > 0 && attention > 0 && (
					<button type="button" className="wf-attention" onClick={() => setSelected(Object.keys(problems)[0] ?? "settings")}>
						<AlertCircle size={13} aria-hidden="true" />
						{t("{n} to fix before saving", { n: attention })}
					</button>
				)}
				{stages.length > 0 && toCheck > 0 && (
					<button type="button" className="wf-attention warn" onClick={() => setSelected(Object.keys(crossed)[0] ?? "settings")}>
						<GitMerge size={13} aria-hidden="true" />
						{t("{n} to check", { n: toCheck })}
					</button>
				)}
			</header>
			{stages.length === 0 ? (
				<div className="wf-panel">
					<div className="wf-start">
						<h3>{t("Give this work group's tasks a route")}</h3>
						<p className="quiet">{t("Each stage's holder passes a task on, or sends it back with what to fix. Start from a common shape and change anything.")}</p>
						<div className="wf-templates">
							{templates.map((template) => {
								const route = template.make();
								return (
									<button key={template.id} type="button" className="wf-template" onClick={() => applyTemplate(template.make)}>
										<strong>{template.title}</strong>
										<span>{template.about}</span>
										{template.id !== "blank" && (
											<span className="wf-template-route" aria-hidden="true">
												{route.map((each, i) => (
													<b key={i}>{each.name}</b>
												))}
											</span>
										)}
									</button>
								);
							})}
						</div>
					</div>
				</div>
			) : (
				<>
					<div className="wf-canvas">
						<FlowDiagram stages={flowOfDrafts(stages)} autoStart={autoStart} noRunner={noRunner} edit={{ selected, onSelect: setSelected, onInsert: insert, onMove: (from, to) => { move(from, to); }, problems }} />
						<p className="wf-hint">{t("Click a stage to set who does it, what it hands on and where it goes next. Drag stages to reorder them, or use + to add one.")}</p>
					</div>
					<div className="wf-panel">
						{stage === undefined ? (
							<Settings list={list} problems={problems.settings ?? []} lead={lead} setLead={setLead} escalateTo={escalateTo} setEscalateTo={setEscalateTo} autonomy={autonomy} setAutonomy={setAutonomy} rounds={rounds} setRounds={setRounds} autoStart={autoStart} setAutoStart={setAutoStart} first={stages[0]?.name.trim() ?? ""} />
						) : (
							<StagePanel
								list={list}
								stage={stage}
								index={index}
								earlier={stages.slice(0, index)}
								later={stages.slice(index + 1)}
								count={stages.length}
								problems={problems[stage.id] ?? []}
								crossing={crossed[stage.id]}
								stages={stages}
								onChange={(patch) => change(stage.id, patch)}
								onMove={(to) => move(index, to)}
								onRemove={() => remove(stage.id)}
								classes={classes.data}
							/>
						)}
						{error !== undefined && error !== null && <p className="inline-error" role="alert">{describe(error)}</p>}
					</div>
				</>
			)}
			<footer className="wf-foot">
				{current !== undefined && (
					<button type="button" className="ghost danger-text" disabled={end.isPending} onClick={() => void askRemove()}>
						{t("Remove workflow")}
					</button>
				)}
				<span className="spacer" />
				<button type="button" className="ghost" onClick={() => void askClose()}>
					{t("Cancel")}
				</button>
				<button type="button" className="primary" disabled={stages.length === 0 || attention > 0 || save.isPending} onClick={() => save.mutate()}>
					{t("Save")}
				</button>
			</footer>
		</div>
	);
}

function Settings(props: { list: WorkGroup; problems: string[]; lead: string; setLead(lead: string): void; escalateTo: string; setEscalateTo(id: string): void; autonomy: number; setAutonomy(n: number): void; rounds: number; setRounds(rounds: number): void; autoStart: boolean; setAutoStart(on: boolean): void; first: string }) {
	const { t } = useI18n();
	const { name } = usePeople();
	const owners = (props.list.members ?? []).filter((member) => !member.user_id.startsWith("acc_") && member.role === "owner");
	const agents = (props.list.members ?? []).filter((member) => isAgent(member.user_id));
	const coordinator = isAgent(props.lead);
	return (
		<>
			<div className="wf-panel-head">
				<Settings2 size={16} aria-hidden="true" />
				<h3>{t("Workflow settings")}</h3>
			</div>
			{props.problems.length > 0 && (
				<p className="inline-error" role="status">
					{props.problems.join(". ")}
				</p>
			)}
			<div className="wf-panel-grid">
				<section className="wf-section">
					<h4>{t("Start and escalation")}</h4>
					<label className="with-label">
						<input type="checkbox" checked={props.autoStart} onChange={(event) => props.setAutoStart(event.target.checked)} />
						<span>{t("Start each new task on this work group at {stage}", { stage: props.first || t("the first stage") })}</span>
					</label>
					<label>
						{t("Lead")}
						<select value={props.lead} onChange={(event) => props.setLead(event.target.value)}>
							{props.lead === "" && <option value="">{t("Choose…")}</option>}
							<optgroup label={t("People")}>
								{owners.map((owner) => (
									<option key={owner.user_id} value={owner.user_id}>
										{name(owner.user_id)}
									</option>
								))}
							</optgroup>
							{agents.length > 0 && (
								<optgroup label={t("Agent teammates")}>
									{agents.map((agent) => (
										<option key={agent.user_id} value={agent.user_id}>
											{name(agent.user_id)}
										</option>
									))}
								</optgroup>
							)}
						</select>
					</label>
					{coordinator && (
						<>
							<label>
								{t("Escalate to")}
								<select value={props.escalateTo} onChange={(event) => props.setEscalateTo(event.target.value)} data-testid="wf-escalate-to">
									{props.escalateTo === "" && <option value="">{t("Choose…")}</option>}
									{owners.map((owner) => (
										<option key={owner.user_id} value={owner.user_id}>
											{name(owner.user_id)}
										</option>
									))}
								</select>
							</label>
							<label>
								{t("Autonomy per task")}
								<input type="number" min={1} max={MAX_AUTONOMY} value={props.autonomy} onChange={(event) => props.setAutonomy(clampAutonomy(Number(event.target.value)))} data-testid="wf-autonomy" />
							</label>
							<p className="wf-help" data-testid="wf-coordinator-help">
								{t("{agent} coordinates: it gets what needs the lead, and may resume, move and start tasks. Each time it does, or a task comes to it, uses one of the task's {n}. When they're used up, the task goes to {person}. Any person acting on the task gives them back.", {
									agent: name(props.lead),
									n: props.autonomy,
									person: props.escalateTo === "" ? t("the person to escalate to") : name(props.escalateTo),
								})}
							</p>
						</>
					)}
					<label>
						{t("Times a task may go back")}
						<input type="number" min={1} max={20} value={props.rounds} onChange={(event) => props.setRounds(Math.min(20, Math.max(1, Number(event.target.value) || 1)))} />
					</label>
					<p className="wf-help">{t("After that, or when a stage's holder has left the work group, the task goes to the lead. A task leaves the workflow when someone sends it outside it; a work group owner can put it back at any stage.")}</p>
				</section>
				<section className="wf-section">
					<h4>{t("How it works")}</h4>
					<ul className="wf-rules">
						<li>{t("Each stage's holder passes a task to the next stage, or sends it back to an earlier one with what to fix. Holders are this work group's members; an agent teammate must take work from this work group.")}</li>
						<li>{t("A stage with several holders gives each task to the one that had it before, or else to the one with the fewest open tasks on this work group.")}</li>
						<li>{t("A member who isn't an owner is asked to agree before tasks come to them, as only a manager gives work without asking. Until they do, their tasks go to the lead.")}</li>
					</ul>
				</section>
			</div>
		</>
	);
}

function StagePanel({ list, stage, index, earlier, later, count, problems, crossing, stages, onChange, onMove, onRemove, classes }: { list: WorkGroup; stage: Draft; index: number; earlier: Draft[]; later: Draft[]; count: number; problems: string[]; crossing?: Crossing; stages: Draft[]; onChange(patch: Partial<Draft>): void; onMove(to: number): void; onRemove(): void; classes: EnvironmentClass[] | undefined }) {
	const { t } = useI18n();
	const label = stage.name.trim() || t("Stage {n}", { n: index + 1 });
	// On a branching workflow the canvas numbers stages by column, so the panel counts the same way.
	const step = stageStep([...earlier, stage, ...later], stage.id);
	return (
		<>
			<div className="wf-panel-head">
				<span className="flow-index" aria-hidden="true">
					{step.at + 1}
				</span>
				<h3>{label}</h3>
				<span className="quiet small">{t("Stage {n} of {count}", { n: step.at + 1, count: step.all })}</span>
				<span className="spacer" />
				<button type="button" className="icon-button" aria-label={t("Move {name} earlier", { name: label })} disabled={index === 0} onClick={() => onMove(index - 1)}>
					<ArrowLeft size={15} aria-hidden="true" />
				</button>
				<button type="button" className="icon-button" aria-label={t("Move {name} later", { name: label })} disabled={index === count - 1} onClick={() => onMove(index + 1)}>
					<ArrowRight size={15} aria-hidden="true" />
				</button>
				<button type="button" className="ghost small danger-text" onClick={onRemove}>
					<Trash2 size={14} aria-hidden="true" />
					{t("Remove {name}", { name: label })}
				</button>
			</div>
			{problems.length > 0 && (
				<p className="inline-error" role="status">
					{problems.join(". ")}
				</p>
			)}
			<div className="wf-panel-grid">
				<section className="wf-section">
					<h4>{t("Who does it")}</h4>
					<label>
						{t("Name")}
						<input value={stage.name} maxLength={60} placeholder={t("Name, such as Review")} aria-label={t("Name of stage {n}", { n: index + 1 })} onChange={(event) => onChange({ name: event.target.value })} />
					</label>
					<Holders list={list} stage={stage} label={label} onChange={(holders) => onChange({ holders })} />
					<label>
						{t("Guide for the holder")}
						<textarea rows={3} value={stage.guide} maxLength={2000} placeholder={t("Optional, such as: run make e2e on the branch")} onChange={(event) => onChange({ guide: event.target.value })} />
					</label>
				</section>
				<div className="wf-section-stack">
					<RouteEditor stage={stage} index={index} earlier={earlier} later={later} label={label} crossing={crossing} stages={stages} onChange={onChange} />
					<section className="wf-section">
						<h4>{t("What it hands on")}</h4>
						<OutputsEditor stage={stage} label={label} onChange={(outputs) => onChange({ outputs, ...pruneConditions(stage, outputs) })} />
					</section>
					<GatesEditor stage={stage} earlier={earlier} stages={stages} label={label} onChange={onChange} />
					<CodeEventsEditor stage={stage} label={label} onChange={onChange} />
					{(stage.environment !== "" || (classes ?? []).length > 0) && <EnvironmentPicker stage={stage} label={label} classes={classes ?? []} onChange={onChange} />}
				</div>
			</div>
		</>
	);
}

/**
 * Where a stage sends a task, said as sentences: where a pass goes (the next stage, another later one, or one of several ways its
 * holder picks between), where changes go back to, and when the stage may be skipped.
 */
function RouteEditor({ stage, index, earlier, later, label, crossing, stages, onChange }: { stage: Draft; index: number; earlier: Draft[]; later: Draft[]; label: string; crossing?: Crossing; stages: Draft[]; onChange(patch: Partial<Draft>): void }) {
	const { t } = useI18n();
	const name = (each: Draft) => each.name.trim() || t("Stage {n}", { n: index + 2 + later.indexOf(each) });
	const following = later[0];
	// A stage without ways of its own passes to the next one, shown as its one way.
	const ways: Way[] = stage.next.length > 0 ? stage.next : following === undefined ? [] : [{ stage: following.id }];
	const choosing = ways.length > 1;
	// A way may be taken by a condition collab checks on the stage's choice or yes/no outputs or the task's priority.
	const fields = [...conditionOutputs(stage.outputs).map((each) => ({ field: `output.${each.key}`, title: each.title.trim() })), { field: PRIORITY, title: t("Priority") }];
	const checked = ways.some((way) => way.if !== undefined);
	// One way to the next stage is the default, saved as none; one way keeps no when, as there's nothing to choose between.
	const setWays = (next: Way[]) => onChange({ next: next.length === 1 ? (next[0]?.stage === following?.id ? [] : [{ stage: next[0]?.stage ?? "" }]) : next });
	const set = (at: number, patch: Partial<Way>) => setWays(ways.map((way, i) => (i === at ? { ...way, ...patch } : way)));
	const unused = () => later.find((each) => !ways.some((way) => way.stage === each.id))?.id ?? "";
	const target = (way: Way, at: number) => (
		<select value={way.stage} aria-label={t("Way {n} of {stage}", { n: at + 1, stage: label })} onChange={(event) => set(at, { stage: event.target.value })}>
			{!later.some((each) => each.id === way.stage) && <option value={way.stage}>{t("Choose…")}</option>}
			{later.map((each) => (
				<option key={each.id} value={each.id}>
					{each === following ? t("{stage} (the next stage)", { stage: name(each) }) : name(each)}
				</option>
			))}
		</select>
	);
	return (
		<section className="wf-section wf-route">
			<h4>{t("Where it goes next")}</h4>
			{ways.length === 0 ? (
				<p className="wf-route-line">
					<Flag size={15} aria-hidden="true" />
					<span>{t("When it passes, the task is done.")}</span>
				</p>
			) : !choosing ? (
				<div className="wf-route-line">
					<ArrowRight size={15} aria-hidden="true" />
					<span>{t("When it passes, it goes to")}</span>
					{ways[0] !== undefined && target(ways[0], 0)}
					{later.length > 1 && (
						<button type="button" className="ghost small" onClick={() => setWays([...ways, { stage: unused() }].map((way) => ({ ...way, when: "" })))}>
							<Split size={14} aria-hidden="true" />
							{t("Let its holder choose between ways")}
						</button>
					)}
					{crossing !== undefined && <CrossingNote stage={label} crossing={crossing} stages={stages} onGo={(to) => setWays([{ stage: to }])} onKeep={() => onChange({ next: [{ stage: crossing.into }] })} />}
				</div>
			) : (
				<div className="wf-route-choice">
					<p className="wf-route-line">
						<Split size={15} aria-hidden="true" />
						<span>{checked ? t("When it passes, it takes the first way whose condition holds:") : t("When it passes, its holder picks one of these ways:")}</span>
					</p>
					<div className="wf-ways">
						{ways.map((way, at) => (
							<div key={at} className="wf-way">
								{target(way, at)}
								<select
									className="wf-way-how"
									value={way.if?.field ?? ""}
									aria-label={t("How way {n} of {stage} is chosen", { n: at + 1, stage: label })}
									onChange={(event) => set(at, { if: event.target.value === "" ? undefined : { field: event.target.value, in: [] } })}
								>
									<option value="">{checked ? t("Otherwise") : t("when")}</option>
									{fields.map((each) => (
										<option key={each.field} value={each.field}>
											{t("Only when {field} is", { field: each.title })}
										</option>
									))}
								</select>
								{way.if !== undefined ? (
									<ValuePicks condition={way.if} outputs={stage.outputs} label={t("Values for way {n} of {stage}", { n: at + 1, stage: label })} onChange={(condition) => set(at, { if: condition })} />
								) : checked ? (
									<span className="wf-way-otherwise">{t("Any other pass")}</span>
								) : (
									<input value={way.when ?? ""} maxLength={300} aria-label={t("When to take way {n} of {stage}", { n: at + 1, stage: label })} placeholder={t("When, such as: it's a bug")} onChange={(event) => set(at, { when: event.target.value })} />
								)}
								<button type="button" className="icon-button" aria-label={t("Remove way {n} of {stage}", { n: at + 1, stage: label })} onClick={() => setWays(ways.filter((_, i) => i !== at))}>
									<X size={14} aria-hidden="true" />
								</button>
							</div>
						))}
					</div>
					{ways.length < Math.min(MAX_WAYS, later.length) && (
						<button type="button" className="ghost small" style={{ alignSelf: "flex-start" }} onClick={() => setWays([...ways, { stage: unused(), when: "" }])}>
							<Plus size={14} aria-hidden="true" />
							{t("Add another way")}
						</button>
					)}
					<p className="wf-help">
						{checked ? t("Collab checks the conditions in order, so the holder doesn't choose; exactly one way is Otherwise.") : t("Ways meet again at a stage more than one goes to.")}
					</p>
				</div>
			)}
			{index > 0 && (
				<div className="wf-route-line">
					<Undo2 size={15} aria-hidden="true" />
					<span>{t("If it needs changes, it goes back to")}</span>
					<select value={stage.on_changes} aria-label={t("Where {stage} sends changes back to", { stage: label })} onChange={(event) => onChange({ on_changes: event.target.value })}>
						<option value="">{t("Nowhere: it can only pass")}</option>
						{earlier.map((each, at) => (
							<option key={each.id} value={each.id}>
								{each.name || t("Stage {n}", { n: at + 1 })}
							</option>
						))}
					</select>
				</div>
			)}
			{index > 0 && (
				<div className="wf-route-line">
					<FastForward size={15} aria-hidden="true" />
					<span>{t("It may be skipped when")}</span>
					<input value={stage.skip_when} maxLength={300} aria-label={t("When {stage} may be skipped", { stage: label })} placeholder={t("Optional, such as: only docs changed")} onChange={(event) => onChange({ skip_when: event.target.value })} />
				</div>
			)}
		</section>
	);
}

/** The values a condition lets through, ticked from those its field can hold. */
function ValuePicks({ condition, outputs, label, onChange }: { condition: Condition; outputs: OutputDraft[]; label: string; onChange(condition: Condition): void }) {
	const { t } = useI18n();
	return (
		<span className="wf-gate-values" role="group" aria-label={label}>
			{valuesOf(condition.field, outputs).map((value) => (
				<label key={String(value)} className="with-label">
					<input
						type="checkbox"
						checked={condition.in.includes(value)}
						onChange={(event) => onChange({ ...condition, in: event.target.checked ? [...condition.in, value] : condition.in.filter((each) => each !== value) })}
					/>
					<span>{valueText(value, t)}</span>
				</label>
			))}
		</span>
	);
}

/**
 * A stage's gates, all off until an owner turns one on: only people hold it, and how many must approve; who may not hold it
 * because they did an earlier stage; what its outputs must say for a pass; and whether only people may skip it.
 */
function GatesEditor({ stage, earlier, stages, label, onChange }: { stage: Draft; earlier: Draft[]; stages: Draft[]; label: string; onChange(patch: Partial<Draft>): void }) {
	const { t } = useI18n();
	const outputs = conditionOutputs(stage.outputs);
	const setPassIf = (field: string, values: (string | number | boolean)[]) =>
		onChange({ pass_if: [...stage.pass_if.filter((each) => each.field !== field), ...(values.length === 0 ? [] : [{ field, in: values }])] });
	return (
		<section className="wf-section wf-gates" aria-label={t("Gates of {stage}", { stage: label })}>
			<h4>
				<ShieldCheck size={15} aria-hidden="true" />
				{t("Gates")}
			</h4>
			<label className="with-label">
				<input type="checkbox" checked={stage.people_only} onChange={(event) => onChange({ people_only: event.target.checked, approvals: event.target.checked ? stage.approvals : 0 })} />
				<span>{t("Only people hold this stage")}</span>
			</label>
			{stage.people_only && (
				<label>
					{t("Approvals needed")}
					<select value={stage.approvals} onChange={(event) => onChange({ approvals: Number(event.target.value) })}>
						<option value={0}>{t("One person's pass")}</option>
						{Array.from({ length: MAX_APPROVALS - MIN_APPROVALS + 1 }, (_, at) => at + MIN_APPROVALS).map((n) => (
							<option key={n} value={n}>
								{t("{n} different people", { n })}
							</option>
						))}
					</select>
				</label>
			)}
			{earlier.length > 0 && (
				<div className="wf-section-field">
					<span className="wf-field-label">{t("Not held by whoever did")}</span>
					<div className="wf-gate-values">
						{earlier.map((each, at) => (
							<label key={each.id} className="with-label">
								<input
									type="checkbox"
									checked={stage.not_held_by.includes(each.id)}
									onChange={(event) => onChange({ not_held_by: event.target.checked ? [...stage.not_held_by, each.id] : stage.not_held_by.filter((id) => id !== each.id) })}
								/>
								<span>{each.name.trim() || t("Stage {n}", { n: at + 1 })}</span>
							</label>
						))}
					</div>
					{separationStarves(stage, stages) && <p className="wf-help warn">{t("Every holder of this stage also did a stage it's kept apart from, so its tasks would go to the lead. Add another holder.")}</p>}
				</div>
			)}
			{outputs.length > 0 && (
				<div className="wf-section-field">
					<span className="wf-field-label">{t("Pass only when")}</span>
					{outputs.map((output) => {
						const field = `output.${output.key}`;
						const condition = stage.pass_if.find((each) => each.field === field) ?? { field, in: [] };
						return (
							<div key={output.key} className="wf-gate-row">
								<span className="wf-gate-output">{output.title.trim()}</span>
								<ValuePicks condition={condition} outputs={stage.outputs} label={t("Values {output} must have to pass {stage}", { output: output.title.trim(), stage: label })} onChange={(next) => setPassIf(field, next.in)} />
							</div>
						);
					})}
					<p className="wf-help">{t("Tick the values a pass needs; with none ticked, any value passes.")}</p>
				</div>
			)}
			{stage.skip_when.trim() !== "" && (
				<label className="with-label">
					<input type="checkbox" checked={stage.skip_by === "people"} onChange={(event) => onChange({ skip_by: event.target.checked ? "people" : "anyone" })} />
					<span>{t("Only people may skip it")}</span>
				</label>
			)}
		</section>
	);
}

/** The labels of a stage's code events, as the editor shows them. */
export const CODE_EVENT_LABELS: Record<CodeEvent, string> = {
	merged: "Pull request merged: pass",
	checks_failed: "A check failed: send back",
	closed: "Closed without merging: to the lead",
};

/** Which of the work group's GitHub events move a task at this stage without its holder, each with its fixed effect. */
function CodeEventsEditor({ stage, label, onChange }: { stage: Draft; label: string; onChange(patch: Partial<Draft>): void }) {
	const { t } = useI18n();
	return (
		<section className="wf-section" aria-label={t("GitHub events of {stage}", { stage: label })}>
			<h4>
				<GitPullRequest size={15} aria-hidden="true" />
				{t("Moves on GitHub events")}
			</h4>
			{CODE_EVENTS.map((event) => (
				<label key={event} className="with-label">
					<input
						type="checkbox"
						checked={stage.code_events.includes(event)}
						onChange={(e) => onChange({ code_events: e.target.checked ? [...stage.code_events, event] : stage.code_events.filter((each) => each !== event) })}
					/>
					<span>{t(CODE_EVENT_LABELS[event])}</span>
				</label>
			))}
			<p className="wf-help">{t("For a task linked to the pull request. Nothing moves until a hook is connected under Code host on the work group's page.")}</p>
		</section>
	);
}

/**
 * The environment class (运行环境) the stage's work runs in: a machine t10-sandbox leases for the task when it reaches
 * the stage, kept for the task's later stages of the same class. Shown only where the deployment offers classes, or for
 * a stage that already names one.
 */
function EnvironmentPicker({ stage, label, classes, onChange }: { stage: Draft; label: string; classes: EnvironmentClass[]; onChange(patch: Partial<Draft>): void }) {
	const { t } = useI18n();
	const known = classes.some((each) => each.name === stage.environment);
	return (
		<section className="wf-section" aria-label={t("Environment of {stage}", { stage: label })}>
			<h4>
				<Server size={15} aria-hidden="true" />
				{t("Environment")}
			</h4>
			<label>
				{t("Runs on")}
				<select value={stage.environment} aria-label={t("Environment of {stage}", { stage: label })} onChange={(event) => onChange({ environment: event.target.value })}>
					<option value="">{t("No machine of its own")}</option>
					{classes.map((each) => (
						<option key={each.name} value={each.name}>
							{each.hosts === 0 ? t("{class} (no machine connected now)", { class: each.name }) : t("{class} ({count} machines)", { class: each.name, count: each.hosts })}
						</option>
					))}
					{stage.environment !== "" && !known && <option value={stage.environment}>{stage.environment}</option>}
				</select>
			</label>
			<p className="wf-help">{t("A task reaching this stage gets a machine of this kind, which its holders keep using until it's done. Tasks wait in line when every machine is busy.")}</p>
		</section>
	);
}

/** Says a stage would cross into another way of a split, and offers where its ways meet instead, or to keep it on purpose. */
function CrossingNote({ stage, crossing, stages, onGo, onKeep }: { stage: string; crossing: Crossing; stages: Draft[]; onGo(to: string): void; onKeep(): void }) {
	const { t } = useI18n();
	const name = (id: string) => {
		const at = stages.findIndex((each) => each.id === id);
		return stages[at]?.name.trim() || t("Stage {n}", { n: at + 1 });
	};
	return (
		<div className="wf-crossing" role="note">
			<p>
				<GitMerge size={14} aria-hidden="true" />
				<span>{t("{into} is on another way from {split}, so tasks from {stage} would cross over to it. Send {stage} to where the ways meet instead?", { into: name(crossing.into), split: name(crossing.split), stage })}</span>
			</p>
			<div className="wf-crossing-actions">
				{crossing.instead.map((id) => (
					<button key={id} type="button" className="ghost small" onClick={() => onGo(id)}>
						{t("Go to {stage}", { stage: name(id) })}
					</button>
				))}
				<button type="button" className="link small" onClick={onKeep}>
					{t("Keep going to {stage}", { stage: name(crossing.into) })}
				</button>
			</div>
		</div>
	);
}

/** A stage's holders as chips, and the list's other members to add. */
function Holders({ list, stage, label, onChange }: { list: WorkGroup; stage: Draft; label: string; onChange(holders: string[]): void }) {
	const { t } = useI18n();
	const { name } = usePeople();
	const members = list.members ?? [];
	const others = members.filter((member) => !stage.holders.includes(member.user_id));
	return (
		<div className="wf-section-field">
			<span className="wf-field-label">{t("Held by")}</span>
			<div className="wf-holders">
				{stage.holders.map((holder) => (
					<span key={holder} className="wf-holder">
						<Avatar name={name(holder)} size={22} />
						{name(holder)}
						{holder.startsWith("acc_") && <Bot size={13} className="quiet" aria-label={t("Agent")} />}
						{mustAgree(list, holder) && (
							<span className="wf-tag warn" title={t("A member who isn't an owner is asked to agree before tasks come to them, as only a manager gives work without asking. Until they do, their tasks go to the lead.")}>
								{t("Asks first")}
							</span>
						)}
						<button type="button" className="icon-button" aria-label={t("Remove {name} from {stage}", { name: name(holder), stage: label })} onClick={() => onChange(stage.holders.filter((each) => each !== holder))}>
							<X size={12} aria-hidden="true" />
						</button>
					</span>
				))}
				{others.length > 0 && stage.holders.length < MAX_HOLDERS && (
					<Menu
						label={t("Add a holder to {stage}", { stage: label })}
						triggerClass="ghost small"
						panelClass="wf-menu"
						trigger={
							<>
								<Plus size={14} aria-hidden="true" />
								{stage.holders.length === 0 ? t("Choose a holder") : t("Add a holder")}
							</>
						}
					>
						{(close) =>
							others.map((member) => (
								<button
									key={member.user_id}
									type="button"
									onClick={() => {
										onChange([...stage.holders, member.user_id]);
										close();
									}}
								>
									<Avatar name={name(member.user_id)} size={22} />
									{name(member.user_id)}
									{member.user_id.startsWith("acc_") ? <span className="wf-tag">{t("Agent")}</span> : mustAgree(list, member.user_id) ? <span className="wf-tag warn">{t("Asks first")}</span> : member.role === "owner" ? <span className="wf-tag">{t("Owner")}</span> : null}
								</button>
							))
						}
					</Menu>
				)}
			</div>
			{stage.holders.length > 1 && <p className="wf-help">{t("A stage with several holders gives each task to the one that had it before, or else to the one with the fewest open tasks on this work group.")}</p>}
		</div>
	);
}

/** A stage's outputs: a title, a kind and whether a pass must fill it. */
function OutputsEditor({ stage, label, onChange }: { stage: Draft; label: string; onChange(outputs: OutputDraft[]): void }) {
	const { t } = useI18n();
	const set = (at: number, patch: Partial<OutputDraft>) => onChange(stage.outputs.map((each, i) => (i === at ? { ...each, ...patch } : each)));
	return (
		<div className="wf-outputs">
			{stage.outputs.length === 0 && <p className="wf-empty-outputs">{t("Nothing yet: the holder passes with a note. Add an output, such as a pull request link, to have every pass fill it in.")}</p>}
			{stage.outputs.map((each, at) => (
				<div key={each.key} className="wf-output">
					<input value={each.title} maxLength={100} aria-label={t("Output {n} of {stage}", { n: at + 1, stage: label })} placeholder={t("Title, such as Pull request")} onChange={(event) => set(at, { title: event.target.value })} />
					<select value={each.kind} aria-label={t("Kind of output {n} of {stage}", { n: at + 1, stage: label })} onChange={(event) => set(at, { kind: event.target.value as OutputKind })}>
						{KINDS.map((kind) => (
							<option key={kind.kind} value={kind.kind}>
								{t(kind.label)}
							</option>
						))}
					</select>
					<label className="with-label">
						<input type="checkbox" checked={each.required} onChange={(event) => set(at, { required: event.target.checked })} />
						<span>{t("Required")}</span>
					</label>
					<button type="button" className="icon-button" aria-label={t("Remove output {n} of {stage}", { n: at + 1, stage: label })} onClick={() => onChange(stage.outputs.filter((_, i) => i !== at))}>
						<X size={14} aria-hidden="true" />
					</button>
					{each.kind === "choice" && (
						<input className="wf-output-values" value={each.options} placeholder={t("Values, such as passed, failed")} aria-label={t("Values of output {n} of {stage}", { n: at + 1, stage: label })} onChange={(event) => set(at, { options: event.target.value })} />
					)}
				</div>
			))}
			{stage.outputs.length < MAX_OUTPUTS && (
				<button type="button" className="ghost small" style={{ alignSelf: "flex-start" }} onClick={() => onChange([...stage.outputs, output("", "string", true)])}>
					<Plus size={14} aria-hidden="true" />
					{t("Add an output to {stage}", { stage: label })}
				</button>
			)}
		</div>
	);
}


