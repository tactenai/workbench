import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bot, Check, Cloud, Crown, Flag, Play, Settings2, Undo2, Unplug } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { Avatar } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { getWorkGroup, type Item, listHandoffs, type Stage, type WorkGroup, type Workflow } from "./api.ts";
import { type AgentWork, AgentWorkBadge, needsPerson, useAgentWork, useAgentWorkText } from "./agentWork.tsx";
import { stageStep } from "./layout.ts";
import { usePeople } from "./usePeople.ts";
import { CODE_HOST_NAME } from "./events.ts";
import "./team.css";

/**
 * One look for a team's work wherever it shows: a list with a workflow is a team, its stages are where its tasks stand,
 * and a task on one names its stage instead of a bare status. The board lays the tasks out in the workflow's columns.
 */

/** A list as one read gives it, shared by every chip and page that names its stages. */
export const useList = (id: string | undefined) =>
	useQuery({ queryKey: ["work-group", id], queryFn: () => getWorkGroup(id as string), enabled: id !== undefined && id !== "", retry: false, staleTime: 60_000 });

/** Where a task stands on its list's workflow, with the list's name when the page doesn't already say it. */
export function StageChip({ item, withList }: { item: Item; withList?: boolean }) {
	const { t } = useI18n();
	const list = useList(item.stage === undefined || item.stage === "" ? undefined : item.work_group_id);
	const stages = list.data?.workflow?.stages ?? [];
	const stage = stages.find((each) => each.id === item.stage);
	if (stage === undefined) return null;
	const { at, all, branched } = stageStep(stages, item.stage);
	return (
		<span className="stage-chip" title={t("Stage {n} of {all} on {list}", { n: at + 1, all, list: list.data?.name ?? "" })}>
			<span className="stage-chip-steps" aria-hidden="true">
				{Array.from({ length: all }, (_, i) => (
					<i key={i} className={i === at ? "here" : !branched && i < at ? "passed" : ""} />
				))}
			</span>
			{withList === true && list.data !== undefined && <span className="stage-chip-list">{list.data.name} ·</span>}
			{stage.name}
			<span className="stage-chip-n">
				{at + 1}/{all}
			</span>
			{(item.rounds ?? 0) > 0 && (
				<span className="stage-chip-back" title={t("Went back {n} times", { n: item.rounds ?? 0 })}>
					<Undo2 size={10} aria-hidden="true" />
					{item.rounds}
				</span>
			)}
		</span>
	);
}

/** A task on the board: its title, who has it, and whether it went back or is due. */
function Card({ item, action, draggable, work }: { item: Item; action?: React.ReactNode; draggable?: boolean; work?: AgentWork }) {
	const { t, day } = useI18n();
	const { me, path } = useWorkspace();
	const { name } = usePeople();
	return (
		<li
			className={`board-card${needsPerson(work) ? " stuck" : ""}${item.owners.includes(me.user_id) ? " mine" : ""}`}
			draggable={draggable}
			onDragStart={
				draggable === true
					? (event) => {
							event.dataTransfer.effectAllowed = "move";
							event.dataTransfer.setData("application/x-t10-item", item.id);
						}
					: undefined
			}
		>
			<Link to={path(`tasks/${item.id}`)} className="board-card-title">
				{item.title}
			</Link>
			<span className="board-card-meta">
				{item.owners.map((owner) => (
					<span key={owner} className="board-card-owner" title={name(owner)}>
						<Avatar name={name(owner)} size={18} />
						{owner.startsWith("acc_") && <Bot size={11} aria-label={t("Agent")} />}
					</span>
				))}
				{item.owners.length === 0 && <span className="quiet">{t("Nobody yet")}</span>}
				{work !== undefined && <AgentWorkBadge work={work} />}
				<span className="spacer" />
				{item.priority === "high" && (
					<span className="flag">
						<Flag size={11} aria-hidden="true" />
						{t("high")}
					</span>
				)}
				{(item.rounds ?? 0) > 0 && (
					<span className="stage-chip-back" title={t("Went back {n} times", { n: item.rounds ?? 0 })}>
						<Undo2 size={10} aria-hidden="true" />
						{item.rounds}
					</span>
				)}
				{item.due_at !== null && item.due_at !== undefined && <span className="due">{day(item.due_at)}</span>}
			</span>
			{action}
		</li>
	);
}

/**
 * A team's open tasks in its workflow's columns: those not started yet, then each stage with who holds it and how many
 * tasks wait there, in the route's order.
 */
export function TeamBoard({
	list,
	items,
	noRunner,
	onStart,
	starting,
	onMove,
	onPass,
	passing,
}: {
	list: WorkGroup;
	items: Item[];
	noRunner: Set<string>;
	onStart?(item: string): void;
	starting?: boolean;
	/** A list owner's move of a task to a stage, by dragging its card there. */
	onMove?(item: string, stage: string): void;
	/** Passes a stage the reader holds that owes no outputs, from its card. */
	onPass?(item: string): void;
	passing?: boolean;
}) {
	const { me, path } = useWorkspace();
	const { t } = useI18n();
	const [over, setOver] = useState<string | null>(null);
	const { name } = usePeople();
	const work = useAgentWork(items);
	const stages = list.workflow?.stages ?? [];
	const first = stages[0];
	const off = items.filter((item) => item.stage === undefined || item.stage === "" || !stages.some((stage) => stage.id === item.stage));
	const columns = [
		...(off.length > 0 ? [{ key: "off", stage: undefined as Stage | undefined, index: 0, items: off }] : []),
		...stages.map((stage, i) => ({ key: stage.id ?? stage.name, stage, index: i + 1, items: items.filter((item) => item.stage === stage.id) })),
	];
	return (
		<>
		<BoardAttention items={items} work={work} />
		<div className="board" role="region" aria-label={t("Board")}>
			{columns.map((column) => {
				const waiting = column.stage?.holders.filter((holder) => noRunner.has(holder)) ?? [];
				return (
					<section
						key={column.key}
						className={`board-column${column.stage === undefined ? " off" : ""}${over === column.key ? " drop" : ""}`}
						aria-label={column.stage?.name ?? t("Not started")}
						onDragOver={
							onMove !== undefined && column.stage?.id !== undefined
								? (event) => {
										if (!event.dataTransfer.types.includes("application/x-t10-item")) return;
										event.preventDefault();
										setOver(column.key);
									}
								: undefined
						}
						onDragLeave={() => setOver((was) => (was === column.key ? null : was))}
						onDrop={
							onMove !== undefined && column.stage?.id !== undefined
								? (event) => {
										event.preventDefault();
										setOver(null);
										const id = event.dataTransfer.getData("application/x-t10-item");
										const stage = column.stage?.id;
										if (id !== "" && stage !== undefined && !column.items.some((item) => item.id === id)) onMove(id, stage);
									}
								: undefined
						}
					>
						<header className="board-column-head">
							<span className="board-column-title">
								{column.stage !== undefined && <span className="flow-index">{column.index}</span>}
								<strong>{column.stage?.name ?? t("Not started")}</strong>
								<span className="board-count">{column.items.length}</span>
							</span>
							{column.stage !== undefined && (
								<span className="board-holders">
									{column.stage.holders.map((holder) => (
										<span key={holder} className="board-holder">
											<Avatar name={name(holder)} size={16} />
											{name(holder)}
										</span>
									))}
								</span>
							)}
							{waiting.length > 0 && (
								<span className="flow-norunner" title={t("{name} works through a runner beside your code, and none is connected, so its work waits.", { name: waiting.map(name).join(", ") })}>
									<Unplug size={11} aria-hidden="true" />
									{t("No runner")}
								</span>
							)}
						</header>
						<ul className="board-cards">
							{column.items.map((item) => (
								<Card
									key={item.id}
									item={item}
									work={work.get(item.id)}
									draggable={onMove !== undefined}
									action={
										column.stage === undefined && first !== undefined && onStart !== undefined ? (
											<button type="button" className="ghost small board-start" disabled={starting} onClick={() => onStart(item.id)}>
												<Play size={12} aria-hidden="true" />
												{t("Start at {stage}", { stage: first.name })}
											</button>
										) : column.stage !== undefined && item.owners.includes(me.user_id) ? (
											(column.stage.outputs?.required.length ?? 0) > 0 || onPass === undefined ? (
												<Link className="button ghost small board-start" to={path(`tasks/${item.id}`)}>
													<Check size={12} aria-hidden="true" />
													{t("Pass with outputs…")}
												</Link>
											) : (
												<button type="button" className="ghost small board-start" disabled={passing} onClick={() => onPass(item.id)}>
													<Check size={12} aria-hidden="true" />
													{column.index === stages.length ? t("Finish: mark done") : t("Pass to {stage}", { stage: stages[column.index]?.name ?? "" })}
												</button>
											)
										) : undefined
									}
								/>
							))}
							{column.items.length === 0 && <li className="board-empty">{t("Nothing here")}</li>}
						</ul>
					</section>
				);
			})}
		</div>
		</>
	);
}

/**
 * Above the board, the tasks whose agent stopped, failed or can't start, each with what happened: every wait on a team
 * ends with a person, and these are the ones nobody is working on.
 */
function BoardAttention({ items, work }: { items: Item[]; work: Map<string, AgentWork> }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const text = useAgentWorkText();
	const stuck = items.flatMap((item) => {
		const state = work.get(item.id);
		// Waiting for a runner has its own banner, for the whole stage.
		return state !== undefined && needsPerson(state) && state.kind !== "no_runner" ? [{ item, state }] : [];
	});
	if (stuck.length === 0) return null;
	return (
		<section className="board-attention" aria-label={t("Needs a person")}>
			<h3>
				<AlertTriangle size={13} aria-hidden="true" />
				{t("Nobody is working on these")}
			</h3>
			<ul>
				{stuck.map(({ item, state }) => (
					<li key={item.id}>
						<Link to={path(`tasks/${item.id}`)}>{item.title}</Link>
						<span className="quiet">
							{text(state)}
							{state.problem !== undefined && state.problem !== "" && `: ${state.problem}`}
						</span>
					</li>
				))}
			</ul>
		</section>
	);
}

/**
 * On a task at a stage: the hand-off that brought it there, in one line: who, from which stage, and when, with Show in
 * Activity. Its note and outputs are in that Activity entry, read once there.
 */
export function StageHandoff({ item, onShow }: { item: Item; onShow?: (handoff: string) => void }) {
	const { t, ago, dateTime } = useI18n();
	const { name } = usePeople();
	const handoffs = useQuery({ queryKey: ["handoffs", item.id, item.version], queryFn: () => listHandoffs(item.id), enabled: item.work_group_id !== undefined, staleTime: 30_000 });
	const place = item.workflow;
	const all = handoffs.data ?? [];
	if (place === undefined || place.stage === null || all.length === 0) return null;
	const stages = place.workflow.stages;
	const stageName = (id: string | undefined) => stages.find((stage) => stage.id === id)?.name ?? "";
	const shown = all.findLast((handoff) => handoff.to_stage === place.stage?.id);
	if (shown === undefined) return null;
	return (
		<div className={`task-handoff-line${shown.result === "changes" ? " changes" : ""}`} aria-label={t("Handed on")} role="group">
			<Avatar name={shown.source === "code_host" ? CODE_HOST_NAME : name(shown.by)} size={20} />
			<strong>{shown.source === "code_host" ? CODE_HOST_NAME : name(shown.by)}</strong>
			{shown.by.startsWith("acc_") && <Bot size={12} aria-label={t("Agent")} />}
			<span>
				{shown.result === "changes"
					? t("sent it back from {from} with changes", { from: stageName(shown.from_stage) })
					: shown.result === "pass"
						? t("passed {from}", { from: stageName(shown.from_stage) })
						: t("put it at {stage}", { stage: stageName(shown.to_stage) })}
			</span>
			<time className="quiet" dateTime={shown.at} title={dateTime(shown.at)}>
				· {ago(Date.parse(shown.at))}
			</time>
			{onShow !== undefined && (
				<button type="button" className="link" onClick={() => onShow(shown.id)}>
					{t("Show in Activity")}
				</button>
			)}
		</div>
	);
}

export { useTeammates } from "./runners.tsx";

/**
 * What a member does on a team: whether they lead it, the stages they hold, and for an agent teammate, where it works
 * and, for an admin, whether its runner is connected, with a link to its page.
 */
export function MemberFacts({ user, workflow, runners, teammates }: { user: string; workflow: Workflow | undefined; runners: Record<string, number> | undefined; teammates: Map<string, { id: string }> }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const held = (workflow?.stages ?? []).filter((stage) => stage.holders.includes(user));
	const teammate = teammates.get(user);
	const agent = user.startsWith("acc_");
	const external = runners !== undefined && runners[user] !== undefined;
	return (
		<span className="member-facts">
			{workflow?.lead === user && (
				<span className="member-fact">
					<Crown size={12} aria-hidden="true" />
					{t("Leads")}
				</span>
			)}
			{held.map((stage) => (
				<span key={stage.id ?? stage.name} className="member-fact stage">
					{t("Holds {stage}", { stage: stage.name })}
				</span>
			))}
			{agent && runners !== undefined && (
				external ? (
					(runners[user] ?? 0) > 0 ? (
						<span className="member-fact ok">
							<Check size={12} aria-hidden="true" />
							{t("Runner connected")}
						</span>
					) : (
						<span className="member-fact warn">
							<Unplug size={12} aria-hidden="true" />
							{t("No runner")}
						</span>
					)
				) : (
					<span className="member-fact">
						<Cloud size={12} aria-hidden="true" />
						{t("In t10")}
					</span>
				)
			)}
			{teammate !== undefined && (
				<Link className="member-fact link" to={path(`teammates/${encodeURIComponent(teammate.id)}`)}>
					<Settings2 size={12} aria-hidden="true" />
					{t("Set up")}
				</Link>
			)}
		</span>
	);
}
