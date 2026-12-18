import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Bot, Check, ChevronDown, CircleDot, Crown, FastForward, Hand, Route, ShieldCheck, Undo2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { Avatar, Menu, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { ApiError } from "../../lib/api.ts";
import { advanceItem, eventsPage, gateRefusal, getWorkGroup, type Item, listHandoffs, outputProblems, putAtStage, setHolding, type Stage, type WorkGroup, type Workflow } from "./api.ts";
import { coordinated, DEFAULT_AUTONOMY, escalation } from "./coordinator.ts";
import { conditionText, gateMessage } from "./gates.ts";
import { formOutput } from "./outputs.ts";
import { usePeople } from "./usePeople.ts";
import { RunnerWaiting, useNoRunner } from "./runners.tsx";
import { StageHandoff } from "./team.tsx";
import { AgentWorkRow, useAgentWork } from "./agentWork.tsx";
import { mustAgree } from "./WorkflowEditor.tsx";
import { FlowDiagram, type FlowStage, flowOf } from "./WorkflowFlow.tsx";
import { usePaged } from "../../lib/paged.tsx";
import { stageActors, taskHolders } from "./activity.ts";
import { stageStep } from "./layout.ts";

/** The route on a list's page, drawn as a flow with each stage's open tasks, and for a list owner, the editor. */
export function WorkGroupWorkflow({ list, isOwner, onSaved, counts }: { list: WorkGroup; isOwner: boolean; onSaved(): void; counts?: Record<string, number> }) {
	const { t } = useI18n();
	const { name } = usePeople();
	const { path } = useWorkspace();
	const noRunner = useNoRunner();
	const workflow = list.workflow;
	if (workflow === undefined && !isOwner) return null;
	const stalled = (workflow?.stages ?? []).filter((stage) => stage.holders.some((holder) => noRunner.has(holder)));
	return (
		<section className="flow-card" aria-label={t("Workflow")}>
			<div className="flow-card-head">
				<h2>{t("Workflow")}</h2>
				{workflow !== undefined && (
					<ul className="flow-facts">
						<li>
							<CircleDot size={13} aria-hidden="true" />
							{workflow.auto_start ? t("New tasks start at {stage}.", { stage: workflow.stages[0]?.name ?? "" }) : t("Tasks join the workflow when someone starts them.")}
						</li>
						<li>
							<Crown size={13} aria-hidden="true" />
							{t("A task that goes back more than {n} times goes to {lead}.", { n: workflow.rounds, lead: name(workflow.lead) })}
						</li>
						{coordinated(workflow) && (
							<li data-testid="flow-coordinator">
								<Bot size={13} aria-hidden="true" />
								{t("{agent} coordinates, up to {n} times a task; then the task goes to {person}.", {
									agent: name(workflow.lead),
									n: workflow.autonomy ?? DEFAULT_AUTONOMY,
									person: name(workflow.escalate_to ?? ""),
								})}
							</li>
						)}
					</ul>
				)}
				<span className="spacer" />
				{isOwner && (
					<Link className={`button ${workflow === undefined ? "primary small" : "ghost small"}`} to={path(`work-groups/${list.id}/workflow`)}>
						<Route size={14} aria-hidden="true" />
						{t(workflow === undefined ? "Set up a workflow" : "Edit workflow")}
					</Link>
				)}
			</div>
			{workflow !== undefined && <HoldingBanner list={list} workflow={workflow} onSaved={onSaved} />}
			{workflow === undefined ? (
				<p className="quiet">{t("Give this work group's tasks a route, such as Build, Review, Test and Approve. Each stage's holder passes a task on, or sends it back with what to fix.")}</p>
			) : (
				<>
					<FlowDiagram stages={flowOf(workflow.stages)} counts={counts} autoStart={workflow.auto_start} noRunner={noRunner} />
					<RunnerWaiting holders={stalled.flatMap((stage) => stage.holders)} stages={stalled.map((stage) => stage.name)} noRunner={noRunner} />
				</>
			)}
		</section>
	);
}

export { mustAgree };

/** For a plain member named on stages: agree to take those tasks, or stop. Only the reporting line gives work without asking. */
function HoldingBanner({ list, workflow, onSaved }: { list: WorkGroup; workflow: Workflow; onSaved(): void }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const { me } = useWorkspace();
	const change = useMutation({ mutationFn: (agree: boolean) => setHolding(list.id, agree), onSuccess: onSaved, onError: (error: Error) => toast(describe(error)) });
	const member = list.members?.find((each) => each.user_id === me.user_id);
	const stages = workflow.stages.filter((stage) => stage.holders.includes(me.user_id)).map((stage) => stage.name);
	if (member === undefined || member.role !== "member" || stages.length === 0) return null;
	return member.holds === true ? (
		<p className="quiet">
			{t("You take tasks at {stages}.", { stages: stages.join(", ") })}{" "}
			<button type="button" className="link" disabled={change.isPending} onClick={() => change.mutate(false)}>
				{t("Stop taking them")}
			</button>
		</p>
	) : (
		<p className="banner card-banner">
			{t("You're named for {stages}. Tasks come to you only once you agree; until then they go to the lead.", { stages: stages.join(", ") })}
			<button type="button" className="primary small" disabled={change.isPending} onClick={() => change.mutate(true)}>
				{t("Agree to take them")}
			</button>
		</p>
	);
}

/**
 * What taking someone off the list, or out of its owners, does to its workflow, for the owner to confirm; empty when nothing.
 * Collab keeps the workflow on the list's members: a lead who stops owning it gives way to another owner, and a holder leaves
 * the stages that have other holders. A stage they hold alone keeps them, so its tasks go to the lead.
 */
export function workflowImpact(workflow: Workflow | undefined, user: string, removing: boolean, t: ReturnType<typeof useI18n>["t"], name: (id: string) => string): string[] {
	if (workflow === undefined) return [];
	const out: string[] = [];
	if (workflow.lead === user) out.push(t("{name} leads this workflow, so another owner of the work group becomes its lead.", { name: name(user) }));
	if (!removing) return out;
	const held = workflow.stages.filter((stage) => stage.holders.includes(user));
	const alone = held.filter((stage) => stage.holders.length === 1).map((stage) => stage.name);
	const shared = held.filter((stage) => stage.holders.length > 1).map((stage) => stage.name);
	if (shared.length > 0) out.push(t("{name} leaves {stages}; its other holders take those tasks.", { name: name(user), stages: shared.join(", ") }));
	if (alone.length > 0) out.push(t("{name} alone holds {stages}, so those tasks go to the lead until you change the workflow.", { name: name(user), stages: alone.join(", ") }));
	if (held.length > 0) out.push(t("Tasks {name} holds now stay with them.", { name: name(user) }));
	return out;
}

/** A stage's holders by name: "A / B" when it has several. */
function useHolders() {
	const { name } = usePeople();
	return (stage: Stage) => stage.holders.map(name).join(" / ");
}

/** The one line that says where a task is: its stage, how far along, who has it and since when. */
/**
 * Where the task stands: its stage, who holds it, since when. Only the task's owners hold it: a stage's configured holders
 * aren't named in their place, so a task nobody holds (its agent retired, say) says so, with Claim for whoever may.
 */
function StageNow({ stages, stage, who, since, rounds, maxRounds, onClaim, claiming }: { stages: Stage[]; stage: Stage; who: string[]; since?: string; rounds: number; maxRounds: number; onClaim?: () => void; claiming?: boolean }) {
	const { t, ago } = useI18n();
	const { name } = usePeople();
	const { at, all, branched } = stageStep(stages, stage.id);
	return (
		<div className={`stage-now${who.length === 0 ? " vacant" : ""}`}>
			<span className="stage-now-step">{t("Stage {n} of {all}", { n: at + 1, all })}</span>
			<strong className="stage-now-name">{stage.name}</strong>
			{who.length === 0 && (
				<span className="stage-now-vacant" role="status">
					<AlertCircle size={14} aria-hidden="true" />
					{t("Nobody holds {stage}", { stage: stage.name })}
				</span>
			)}
			{who.length === 0 && onClaim !== undefined && (
				<button type="button" className="primary small" disabled={claiming} onClick={onClaim}>
					<Hand size={14} aria-hidden="true" />
					{t("Claim")}
				</button>
			)}
			{who.length > 0 && (
				<span className="stage-now-who">
					{who.slice(0, 3).map((id) => (
						<Avatar key={id} name={name(id)} size={20} />
					))}
					{t("with {name}", { name: who.map(name).join(", ") })}
				</span>
			)}
			{since !== undefined && <span className="quiet">{t("Since {when}", { when: ago(Date.parse(since)) })}</span>}
			{rounds > 0 && (
				<span className="stage-now-back" title={t("Went back {n} of {max} times.", { n: rounds, max: maxRounds })}>
					<Undo2 size={12} aria-hidden="true" />
					{rounds}
				</span>
			)}
			<span className="stage-now-bar" aria-hidden="true">
				{Array.from({ length: all }, (_, i) => (
					<i key={i} className={i === at ? "here" : !branched && i < at ? "passed" : ""} />
				))}
			</span>
		</div>
	);
}

/**
 * On a phone, the task's stages top to bottom in place of the diagram (CSS shows one or the other): each stage's number,
 * name and holder, those passed with a check, the current one filled and tagged Now. On a branching workflow only the
 * current one is marked, as the diagram does.
 */
function StageSteps({ stages, current, branched, hideHolders }: { stages: FlowStage[]; current?: string; branched: boolean; hideHolders: boolean }) {
	const { t } = useI18n();
	const { name } = usePeople();
	const at = stages.findIndex((stage) => stage.id === current);
	return (
		<ol className="stage-steps" aria-label={t("Workflow")}>
			{stages.map((stage, index) => {
				const state = index === at ? "current" : branched || at < 0 ? "" : index < at ? "passed" : "ahead";
				const holders = stage.holders.filter((holder) => holder !== "");
				return (
					<li key={stage.id} className={`stage-step ${state}`} aria-current={index === at ? "step" : undefined}>
						<span className="stage-step-index" aria-hidden="true">
							{state === "passed" ? <Check size={12} /> : index + 1}
						</span>
						<span className="stage-step-name">{stage.name}</span>
						{index === at && <span className="flow-here">{t("Now")}</span>}
						{!hideHolders && <span className="stage-step-who">{holders.length === 0 ? t("No holder yet") : holders.map(name).join(", ")}</span>}
					</li>
				);
			})}
		</ol>
	);
}

/** Where a task stands on its list's workflow, and its holder's two ways on: pass, or send back with what to fix. */
export function TaskWorkflow({ item, onClaim, claiming, onShowHandoff }: { item: Item; onClaim?: () => void; claiming?: boolean; onShowHandoff?: (handoff: string) => void }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const { me } = useWorkspace();
	const { name } = usePeople();
	const client = useQueryClient();
	// The same read StageHandoff makes: the latest move to the task's stage says since when it's there.
	const handoffs = useQuery({ queryKey: ["handoffs", item.id, item.version], queryFn: () => listHandoffs(item.id), enabled: item.workflow?.stage != null, staleTime: 30_000 });
	// The note form is for sending back with what to fix, for skipping ahead with why, or for passing a stage that owes outputs.
	const [noting, setNoting] = useState<{ result: "changes" } | { result: "pass"; to: string; name: string; skips: string } | { result: "outputs"; name: string; to?: string } | null>(null);
	const [note, setNote] = useState("");
	const [values, setValues] = useState<Record<string, string>>({});
	const place = item.workflow;
	const list = useQuery({ queryKey: ["work-group", item.work_group_id], queryFn: () => getWorkGroup(item.work_group_id as string), enabled: place !== undefined, retry: false, staleTime: 60_000 });
	const done = () => {
		setNoting(null);
		setNote("");
		setValues({});
		void client.invalidateQueries({ queryKey: ["item", item.id] });
		void client.invalidateQueries({ queryKey: ["items"] });
		void client.invalidateQueries({ queryKey: ["events", item.id] });
	};
	const failed = (error: Error) => toast(describe(error));
	// The stage's output titles by key, so a gate's refusal names them as the form does.
	const titles = Object.fromEntries(Object.entries(place?.stage?.outputs?.properties ?? {}).map(([key, field]) => [key, field.title ?? key]));
	const gateText = (error: unknown) => (error instanceof ApiError && gateRefusal(error) !== undefined ? gateMessage((error as ApiError).code, (error as ApiError).message, titles, t) : undefined);
	const advance = useMutation({
		mutationFn: ({ result, text, to, output }: { result: "pass" | "changes"; text: string; to?: string; output?: Record<string, unknown> }) => advanceItem(item.id, result, text, to, output),
		onSuccess: done,
		// The pass form shows a refused output beside each field, and a gate's refusal above its buttons, keeping what was typed;
		// anything else, or a refusal with no form open, is a toast.
		onError: (error: Error, asked) => {
			if (asked.output !== undefined && (outputProblems(error) !== undefined || gateText(error) !== undefined)) return;
			toast(gateText(error) ?? describe(error));
		},
	});
	const holders = useHolders();
	const noRunner = useNoRunner();
	// The task page reads the same events for its Activity; the diagram names who did each stage from them.
	const events = usePaged(["events", item.id], (cursor) => eventsPage(item.id, cursor));
	const put = useMutation({ mutationFn: (stage?: string) => putAtStage(item.id, stage), onSuccess: done, onError: failed });
	// TaskStatus says an agent told about the task is working on it, and RunnerWaiting that its runner isn't connected.
	const work = useAgentWork([item], { runs: true }).get(item.id);
	// A run someone here can stop shows anyway, with its Stop.
	const showWork = work !== undefined && work.kind !== "no_runner" && !(work.kind === "working" && work.run === undefined && (item.working ?? []).some((entry) => entry.user_id === work.agent));
	if (place === undefined) return null;
	const workflow: Workflow = place.workflow;
	const closed = item.status === "done" || item.status === "cancelled";
	const holds = item.owners.includes(me.user_id);
	const listOwner = list.data?.members?.some((member) => member.user_id === me.user_id && member.role === "owner") ?? false;
	const stage = place.stage;
	const first = workflow.stages[0];
	const busy = advance.isPending || put.isPending;
	const outputs = stage?.outputs !== undefined && stage.outputs.order.length > 0 ? stage.outputs : undefined;
	const problems = outputProblems(advance.error) ?? {};
	const refused = gateText(advance.error);
	// At a stage that needs several approvals, each holder who hasn't approved yet approves; the last one needed passes it on.
	const approvals = place.approvals;
	const approved = approvals?.given.includes(me.user_id) === true;
	const passLabel = (to: string, finish: boolean) => (approvals !== undefined ? t("Approve") : finish ? t("Finish: mark done") : t("Pass to {stage}", { stage: to }));
	const escalated = escalation(events.data ?? []);
	// A finished task's history says how it went; the bar is for work in progress.
	if (closed) return null;
	const flowStages = stage === null ? flowOf(workflow.stages) : taskHolders(flowOf(workflow.stages), stage.id, item.owners, stageActors(events.data ?? []));
	return (
		<section className="task-workflow" aria-label={t("Workflow")}>
			{stage !== null && <StageNow stages={workflow.stages} stage={stage} who={item.owners} since={handoffs.data?.findLast((handoff) => handoff.to_stage === stage.id)?.at} rounds={place.rounds} maxRounds={workflow.rounds} onClaim={item.can?.claim === true ? onClaim : undefined} claiming={claiming} />}
			{stage !== null && approvals !== undefined && (
				<p className="stage-approvals" role="status">
					<ShieldCheck size={14} aria-hidden="true" />
					<strong>{t("{given} of {needed} approved", { given: approvals.given.length, needed: approvals.needed })}</strong>
					{approvals.given.length > 0 && <span className="quiet">{approvals.given.map(name).join(", ")}</span>}
				</p>
			)}
			{coordinated(workflow) && (
				<p className="stage-coordinator" role="status" data-testid="coordinator-budget">
					<Bot size={14} aria-hidden="true" />
					<strong>{t("Coordinator: {used} of {autonomy} used", { used: place.autonomy_used ?? 0, autonomy: workflow.autonomy ?? DEFAULT_AUTONOMY })}</strong>
					<span className="quiet">{name(workflow.lead)}</span>
				</p>
			)}
			{escalated !== undefined && (
				<div className="stage-escalated" role="status" data-testid="coordinator-escalated">
					<p>
						<AlertCircle size={14} aria-hidden="true" />
						<strong>{escalated.by === "coordinator" ? t("Escalated by the coordinator") : t("Escalated: the coordinator's budget is spent")}</strong>
						{escalated.to !== "" && <span className="quiet">{t("to {name}", { name: name(escalated.to) })}</span>}
					</p>
					{escalated.note !== "" && <p className="quiet">{escalated.note}</p>}
				</div>
			)}
			<FlowDiagram
				compact
				backs="current"
				stages={flowStages}
				current={stage?.id ?? undefined}
				autoStart={workflow.auto_start}
				noRunner={noRunner}
				hideHolders={stage === null}
			/>
			<StageSteps stages={flowStages} current={stage?.id ?? undefined} branched={stageStep(workflow.stages, stage?.id ?? undefined).branched} hideHolders={stage === null} />
			{stage !== null && <RunnerWaiting holders={item.owners.length > 0 ? item.owners : stage.holders} stages={[stage.name]} noRunner={noRunner} />}
			{stage !== null ? (
				<>
					{stage.guide !== undefined && stage.guide !== "" && <p className="quiet plain">{stage.guide}</p>}
					{showWork && <AgentWorkRow work={work} item={item} />}
					<StageHandoff item={item} onShow={onShowHandoff} />
				</>
			) : (
				<p className="quiet">{t("Not on this work group's workflow.")}</p>
			)}
			<div className="row-actions">
				{stage !== null && holds && !approved && place.pass !== undefined && (
					<button
						type="button"
						className="primary small"
						disabled={busy}
						onClick={() => (outputs === undefined ? advance.mutate({ result: "pass", text: "" }) : setNoting({ result: "outputs", name: place.pass?.done === true ? "" : (place.pass?.name ?? "") }))}
					>
						<Check size={14} aria-hidden="true" />
						{passLabel(place.pass.name ?? "", place.pass.done === true)}
					</button>
				)}
				{stage !== null && holds && approved && <span className="quiet small">{t("You approved. It goes on when enough others do.")}</span>}
				{/* At a checked split collab picks the way, so there's one Pass, with the ways' conditions on hover. */}
				{stage !== null && holds && !approved && place.checked === true && (
					<button
						type="button"
						className="primary small"
						disabled={busy}
						title={(place.ways ?? []).map((way) => `${way.name ?? ""}: ${way.if === undefined ? t("Otherwise") : conditionText(way.if, Object.entries(titles).map(([key, title]) => ({ key, title })), t)}`).join("\n")}
						onClick={() => (outputs === undefined ? advance.mutate({ result: "pass", text: "" }) : setNoting({ result: "outputs", name: "" }))}
					>
						<Check size={14} aria-hidden="true" />
						{approvals !== undefined ? t("Approve") : t("Pass")}
					</button>
				)}
				{stage !== null &&
					holds &&
					!approved &&
					place.checked !== true &&
					(place.ways ?? []).map((way) => (
						<button
							key={way.stage}
							type="button"
							className="primary small pass-way"
							disabled={busy}
							onClick={() => (outputs === undefined ? advance.mutate({ result: "pass", text: "", to: way.stage }) : setNoting({ result: "outputs", name: way.name ?? "", to: way.stage }))}
						>
							<span className="pass-way-to">
								<Check size={14} aria-hidden="true" />
								{passLabel(way.name ?? "", false)}
							</span>
							{way.when !== undefined && way.when !== "" && <span className="pass-way-when">{way.when}</span>}
						</button>
					))}
				{stage !== null &&
					holds &&
					noting === null &&
					(place.skip ?? []).map((step) => {
						const skips = (step.skips ?? []).map((id) => workflow.stages.find((each) => each.id === id)?.name ?? id).join(", ");
						return (
							<button
								key={step.stage}
								type="button"
								className="ghost small"
								disabled={busy}
								title={(step.skips ?? []).map((id) => workflow.stages.find((each) => each.id === id)?.skip_when ?? "").join("; ")}
								onClick={() => setNoting({ result: "pass", to: step.stage ?? "", name: step.name ?? "", skips })}
							>
								<FastForward size={14} aria-hidden="true" />
								{t("Skip {skips}: pass to {stage}", { skips, stage: step.name ?? "" })}
							</button>
						);
					})}
				{stage !== null && holds && place.changes !== undefined && noting === null && (
					<button type="button" className="ghost small" disabled={busy} onClick={() => setNoting({ result: "changes" })}>
						<Undo2 size={14} aria-hidden="true" />
						{place.changes.reason === "rounds" ? t("Send back: goes to {name}", { name: name(place.changes.to ?? "") }) : t("Send back to {stage}", { stage: place.changes.name ?? "" })}
					</button>
				)}
				{stage === null && first !== undefined && (holds || listOwner) && (
					<button type="button" className="primary small" disabled={busy} onClick={() => put.mutate(undefined)}>
						<Route size={14} aria-hidden="true" />
						{t("Start at {stage}", { stage: first.name })}
					</button>
				)}
				{listOwner && (
					<Menu
						label={t("Put at a stage")}
						triggerClass="ghost small"
						panelClass="wf-menu"
						trigger={
							<>
								{t("Put at a stage…")}
								<ChevronDown size={14} aria-hidden="true" />
							</>
						}
					>
						{(close) =>
							workflow.stages.map((each) => (
								<button
									key={each.id}
									type="button"
									disabled={busy || each.id === stage?.id}
									onClick={() => {
										close();
										put.mutate(each.id);
									}}
								>
									<strong>{each.name}</strong>
									<span className="quiet">{holders(each)}</span>
								</button>
							))
						}
					</Menu>
				)}
			</div>
			{noting?.result === "outputs" && outputs !== undefined && (
				<form
					className="fix-note pass-form"
					aria-label={t("Pass with outputs")}
					onSubmit={(event) => {
						event.preventDefault();
						advance.mutate({ result: "pass", text: note.trim(), output: formOutput(outputs, values), ...(noting.to === undefined ? {} : { to: noting.to }) });
					}}
				>
					<p className="quiet">{t("What {stage} hands on. Required ones are marked.", { stage: stage?.name ?? "" })}</p>
					{outputs.order.map((key) => {
						const field = outputs.properties[key];
						if (field === undefined) return null;
						const label = `${field.title ?? key}${outputs.required.includes(key) ? " *" : ""}`;
						const set = (value: string) => setValues({ ...values, [key]: value });
						return (
							<label key={key}>
								{label}
								{field.enum !== undefined ? (
									<select value={values[key] ?? ""} onChange={(event) => set(event.target.value)}>
										<option value="">{t("Choose…")}</option>
										{field.enum.map((option) => (
											<option key={String(option)} value={String(option)}>
												{String(option)}
											</option>
										))}
									</select>
								) : field.type === "boolean" ? (
									<select value={values[key] ?? ""} onChange={(event) => set(event.target.value)}>
										<option value="">{t("Choose…")}</option>
										<option value="true">{t("Yes")}</option>
										<option value="false">{t("No")}</option>
									</select>
								) : (
									<input
										type={field.type === "number" || field.type === "integer" ? "number" : "text"}
										value={values[key] ?? ""}
										placeholder={field.type === "link" ? "https://" : undefined}
										onChange={(event) => set(event.target.value)}
									/>
								)}
								{problems[key] !== undefined && (
									<span className="inline-error" role="alert">
										{t(problems[key] === "missing" ? "Required" : problems[key] === "invalid" ? "This doesn't fit the field" : "Not one of this stage's outputs")}
									</span>
								)}
							</label>
						);
					})}
					{refused !== undefined && (
						<p className="inline-error" role="alert">
							{refused}
						</p>
					)}
					<label>
						{t("Note for the next stage")}
						<textarea rows={3} value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
					</label>
					<div className="row-actions">
						<button
							type="button"
							className="ghost small"
							onClick={() => {
								setNoting(null);
								advance.reset();
							}}
						>
							{t("Cancel")}
						</button>
						<button type="submit" className="primary small" disabled={busy}>
							{approvals !== undefined ? t("Approve") : place.checked === true ? t("Pass") : noting.name === "" ? t("Finish: mark done") : t("Pass to {stage}", { stage: noting.name })}
						</button>
					</div>
				</form>
			)}
			{noting !== null && noting.result !== "outputs" && (
				<form

					className="fix-note"
					onSubmit={(event) => {
						event.preventDefault();
						if (note.trim() === "") return;
						advance.mutate(noting.result === "changes" ? { result: "changes", text: note.trim() } : { result: "pass", text: note.trim(), to: noting.to });
					}}
				>
					<label>
						{noting.result === "changes" ? t("What needs fixing?") : t("Why can {skips} be skipped?", { skips: noting.skips })}
						<textarea rows={3} value={note} maxLength={2000} autoFocus onChange={(event) => setNote(event.target.value)} />
					</label>
					<div className="row-actions">
						<button type="button" className="ghost small" onClick={() => setNoting(null)}>
							{t("Cancel")}
						</button>
						<button type="submit" className="primary small" disabled={note.trim() === "" || busy}>
							{noting.result === "changes" ? t("Send back") : t("Pass to {stage}", { stage: noting.name })}
						</button>
					</div>
				</form>
			)}
		</section>
	);
}
