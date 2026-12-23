import { AlertCircle, Bot, Check, CircleDot, FastForward, Flag, Link2, Plus, Server, Undo2, Unplug } from "lucide-react";
import { type CSSProperties, type DragEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Avatar } from "../../lib/ui.tsx";
import type { Stage, Way } from "./api.ts";
import { labelledWays } from "./gates.ts";
import { backsFrom, type Edge, type Layout, layout } from "./layout.ts";
import type { OutputDraft, OutputKind } from "./outputs.ts";
import { usePeople } from "./usePeople.ts";
import "./flow.css";

/** A stage as the diagram draws it, from a saved workflow or from the editor's draft. */
export type FlowStage = {
	id: string;
	name: string;
	holders: string[];
	on_changes?: string;
	guide?: string;
	skip_when?: string;
	next?: Way[];
	/** The environment class its work runs in (运行环境). */
	environment?: string;
	outputs: { title: string; kind: OutputKind; required: boolean }[];
	/** The outputs' keys, which a checked way's condition names. */
	keys?: { key: string; title: string }[];
};

export const flowOf = (stages: Stage[]): FlowStage[] =>
	stages.map((stage, index) => ({
		id: stage.id ?? `stage_${index}`,
		name: stage.name,
		holders: stage.holders,
		on_changes: stage.on_changes,
		guide: stage.guide,
		skip_when: stage.skip_when,
		...(stage.environment === undefined || stage.environment === "" ? {} : { environment: stage.environment }),
		...(stage.next === undefined || stage.next.length === 0 ? {} : { next: stage.next }),
		keys: (stage.outputs?.order ?? []).map((key) => ({ key, title: stage.outputs?.properties[key]?.title ?? key })),
		outputs: (stage.outputs?.order ?? []).flatMap((key) => {
			const field = stage.outputs?.properties[key];
			if (field === undefined) return [];
			const kind: OutputKind = field.type === "link" ? "link" : field.type === "boolean" ? "boolean" : field.type === "number" || field.type === "integer" ? "number" : field.enum !== undefined ? "choice" : "string";
			return [{ title: field.title ?? key, kind, required: stage.outputs?.required.includes(key) ?? false }];
		}),
	}));

export const flowOfDrafts = (stages: { id: string; name: string; holders: string[]; on_changes: string; guide: string; skip_when: string; next: Way[]; outputs: OutputDraft[]; environment?: string }[]): FlowStage[] =>
	stages.map((stage) => ({
		...stage,
		environment: stage.environment === "" ? undefined : stage.environment,
		on_changes: stage.on_changes === "" ? undefined : stage.on_changes,
		next: stage.next.filter((way) => way.stage !== ""),
		outputs: stage.outputs.filter((output) => output.title.trim() !== "").map((output) => ({ title: output.title.trim(), kind: output.kind, required: output.required })),
		keys: stage.outputs.map((output) => ({ key: output.key, title: output.title.trim() })),
	}));

/** Ways back, each in its own lane below the stages so that two never cross: a lane takes column spans that don't overlap. */
function lanes(stages: FlowStage[], column: Record<string, number>) {
	const edges = stages
		.map((stage, at) => ({ at, to: stages.findIndex((other) => other.id === stage.on_changes), stage }))
		.filter((edge) => edge.to >= 0 && edge.to < edge.at)
		.map((edge) => ({ from: column[edge.stage.id] ?? edge.at + 1, to: column[stages[edge.to]?.id ?? ""] ?? edge.to + 1, toName: stages[edge.to]?.name ?? "", stage: edge.stage }))
		.sort((a, b) => a.from - a.to - (b.from - b.to));
	const rows: { to: number; from: number }[][] = [];
	return edges.map((edge) => {
		let row = rows.findIndex((taken) => taken.every((other) => edge.from < other.to || edge.to > other.from));
		if (row < 0) row = rows.push([]) - 1;
		rows[row]?.push(edge);
		return { ...edge, row };
	});
}

export type FlowEdit = {
	/** A stage's ID, or "settings" for the start. */
	selected: string;
	onSelect(id: string): void;
	onInsert(at: number): void;
	onMove(from: number, to: number): void;
	problems: Record<string, string[]>;
};

/**
 * A list's workflow as a flow: a start, its stages left to right with who holds each and what each hands on, done, and each
 * way back drawn underneath. On a task it marks where the task is; in the editor each stage is picked, dragged or added to.
 */
export function FlowDiagram({
	stages: given,
	current,
	compact,
	counts,
	autoStart,
	edit,
	nameOf,
	noRunner,
	hideHolders,
	backs: whichBacks = "all",
}: {
	stages: FlowStage[];
	current?: string;
	compact?: boolean;
	counts?: Record<string, number>;
	autoStart?: boolean;
	edit?: FlowEdit;
	/** Names holders that aren't accounts yet, such as New team's roles before it makes them. */
	nameOf?: (holder: string) => string | undefined;
	/** Holders whose work only a runner beside the code takes, and that have none connected. */
	noRunner?: Set<string>;
	/** Stages only, for a task that isn't on the workflow: naming holders would say they're on it. */
	hideHolders?: boolean;
	/** Which ways back to draw: every one (the editor, a work group), or only the current stage's (a task). */
	backs?: "all" | "current";
}) {
	const { t } = useI18n();
	// A checked way's line reads its condition, and the fallback's "Otherwise".
	const stages = given.map((stage) => (stage.next === undefined ? stage : { ...stage, next: labelledWays(stage.next, stage.keys ?? [], t) }));
	const people = usePeople();
	const name = (holder: string) => nameOf?.(holder) ?? people.name(holder);
	const [dragging, setDragging] = useState<number | null>(null);
	const box = useRef<HTMLDivElement>(null);
	// Where a task stands is in view on a narrow screen too: the flow scrolls its own row, never the page.
	useEffect(() => {
		const flow = box.current;
		const here = flow?.querySelector<HTMLElement>(".flow-node.current");
		if (flow === null || here === null || here === undefined || flow.scrollWidth <= flow.clientWidth) return;
		const at = here.getBoundingClientRect();
		flow.scrollLeft += at.left - flow.getBoundingClientRect().left - (flow.clientWidth - at.width) / 2;
	}, [current]);
	const [over, setOver] = useState<number | null>(null);
	const at = stages.findIndex((stage) => stage.id === current);
	const laid = layout(stages);
	const branched = laid.branched;
	const back = lanes(whichBacks === "current" ? backsFrom(stages, current) : stages, laid.column);
	const columns = laid.columns + 2;
	const canvas = useRef<HTMLDivElement>(null);
	const backs: Back[] = back.map((edge) => ({ from: edge.stage.id, to: edge.stage.on_changes ?? "", text: t("{from} sends changes back to {to}", { from: edge.stage.name, to: edge.toName }) }));
	const lines = useLines(canvas, branched ? laid : undefined, backs);
	const drop = (index: number) => (event: DragEvent) => {
		event.preventDefault();
		if (dragging !== null && dragging !== index) edit?.onMove(dragging, index);
		setDragging(null);
		setOver(null);
	};
	// A branching workflow's lines are drawn over the grid (useLines), so a cell keeps only the editor's place to add a stage.
	const arrow = (after: number) => (
		<span className={`flow-arrow${branched ? " bare" : ""}${!branched && at >= 0 && after <= at ? " reached" : ""}`} aria-hidden={edit === undefined ? "true" : undefined}>
			{!branched && (
				<svg viewBox="0 0 40 10" preserveAspectRatio="none" aria-hidden="true">
					<line x1="0" y1="5" x2="36" y2="5" />
					<path d="M33 1 L39 5 L33 9" />
				</svg>
			)}
			{edit !== undefined && stages.length < 12 && (
				<button type="button" className="flow-insert" aria-label={after === 0 ? t("Add a stage at the start") : t("Add a stage after {stage}", { stage: stages[after - 1]?.name || t("Stage {n}", { n: after }) })} onClick={() => edit.onInsert(after)}>
					<Plus size={12} aria-hidden="true" />
				</button>
			)}
		</span>
	);
	return (
		<div ref={box} className={`flow${compact === true ? " compact" : ""}${edit !== undefined ? " editing" : ""}${branched ? " branched" : ""}`}>
			<div ref={canvas} className="flow-canvas">
			<ol className="flow-grid" style={{ gridTemplateColumns: `auto repeat(${laid.columns}, minmax(${compact === true ? 8 : 9.5}rem, 1fr)) auto` }} aria-label={t("Workflow")}>
				<li className="flow-cell flow-end-cell" style={{ gridColumn: 1, gridRow: 1 }}>
					{edit === undefined ? (
						<span data-flow="start" className="flow-terminal" title={autoStart === true ? t("New tasks start at {stage}.", { stage: stages[0]?.name ?? "" }) : t("Tasks join the workflow when someone starts them.")}>
							<CircleDot size={14} aria-hidden="true" />
							{t("Start")}
						</span>
					) : (
						<button type="button" data-flow="start" className={`flow-terminal${edit.selected === "settings" ? " selected" : ""}`} aria-pressed={edit.selected === "settings"} onClick={() => edit.onSelect("settings")}>
							<CircleDot size={14} aria-hidden="true" />
							{t("Start")}
						</button>
					)}
					{arrow(0)}
				</li>
				{stages.map((stage, index) => {
					const problems = edit?.problems[stage.id] ?? [];
					// A branching workflow doesn't say which way a task came, so on it only the task's stage is marked.
					const state = index === at ? " current" : branched ? "" : at >= 0 && index < at ? " passed" : at >= 0 ? " ahead" : "";
					const column = laid.column[stage.id] ?? index + 1;
					const row = laid.row[stage.id] ?? 0;
					const body = (
						<>
							<span className="flow-node-head">
								<span className="flow-index" aria-hidden="true">
									{state === " passed" ? <Check size={11} /> : branched ? column : index + 1}
								</span>
								<strong className="flow-name">{stage.name || t("Untitled stage")}</strong>
								{counts !== undefined && (counts[stage.id] ?? 0) > 0 && <span className="flow-count">{t("{n} open", { n: counts[stage.id] ?? 0 })}</span>}
								{problems.length > 0 && <AlertCircle size={14} className="flow-problem" aria-label={problems.join(". ")} />}
								{/* On the task page the line above the flow names the stage, so the compact flow leaves the room to its name. */}
								{index === at && <span className="flow-here">{t("Now")}</span>}
							</span>
							{hideHolders !== true && <span className="flow-holders">
								{stage.holders.filter((holder) => holder !== "").length === 0 ? (
									<span className="quiet">{t("No holder yet")}</span>
								) : (
									stage.holders
										.filter((holder) => holder !== "")
										.map((holder) => (
											<span key={holder} className="flow-holder">
												<Avatar name={name(holder)} size={compact === true ? 18 : 20} />
												<span className="flow-holder-name">{name(holder)}</span>
												{(holder.startsWith("acc_") || holder.startsWith("role:")) && <Bot size={12} className="quiet" aria-label={t("Agent")} />}
											</span>
										))
								)}
							</span>}
							{hideHolders !== true && stage.holders.some((holder) => noRunner?.has(holder) === true) && (
								<span
									className="flow-norunner"
									title={t("{name} works through a runner beside your code, and none is connected, so its work waits.", { name: stage.holders.filter((holder) => noRunner?.has(holder) === true).map(name).join(", ") })}
								>
									<Unplug size={11} aria-hidden="true" />
									{t("No runner")}
								</span>
							)}
							{compact !== true && stage.outputs.length > 0 && (
								<span className="flow-outputs">
									<span className="flow-label" aria-hidden="true">{t("Hands on")}</span>
									<span className="sr-only">{t("{stage} hands on:", { stage: stage.name })} </span>
									{stage.outputs.map((output, i) => (
										<span key={i} className={`flow-output${output.required ? " required" : ""}`} title={output.required ? t("Required") : t("Optional")}>
											{output.kind === "link" && <Link2 size={11} aria-hidden="true" />}
											{output.title}
											{output.required && <span className="sr-only"> {t("(required)")}</span>}
											{i < stage.outputs.length - 1 && <span className="sr-only">, </span>}
										</span>
									))}
								</span>
							)}
							{compact !== true && stage.guide !== undefined && stage.guide !== "" && <span className="flow-guide">{stage.guide}</span>}
							{stage.environment !== undefined && (
								<span className="flow-environment" data-testid="stage-environment">
									<Server size={11} aria-hidden="true" />
									{t("Environment: {class}", { class: stage.environment })}
								</span>
							)}
							{index > 0 && stage.skip_when !== undefined && stage.skip_when !== "" && (
								<span className="flow-skip" title={t("May be skipped when: {when}", { when: stage.skip_when })}>
									<FastForward size={11} aria-hidden="true" />
									{compact === true ? t("optional") : t("Skip when {when}", { when: stage.skip_when })}
								</span>
							)}
						</>
					);
					return (
						<li
							key={stage.id}
							className={`flow-cell${over === index && dragging !== index ? " drop" : ""}${dragging === index ? " dragging" : ""}`}
							style={{ gridColumn: column + 1, gridRow: row + 1, ...(branched && row < laid.rows - 1 ? { marginBottom: "var(--flow-row-gap)" } : {}) }}
							onDragOver={edit === undefined ? undefined : (event) => { event.preventDefault(); setOver(index); }}
							onDragLeave={edit === undefined ? undefined : () => setOver((was) => (was === index ? null : was))}
							onDrop={edit === undefined ? undefined : drop(index)}
						>
							{edit === undefined ? (
								<div data-flow={stage.id} className={`flow-node${state}`} aria-current={index === at ? "step" : undefined}>
									{body}
								</div>
							) : (
								<button
									type="button"
									data-flow={stage.id}
									className={`flow-node${edit.selected === stage.id ? " selected" : ""}${problems.length > 0 ? " invalid" : ""}`}
									aria-pressed={edit.selected === stage.id}
									aria-label={t("Edit {stage}", { stage: stage.name || t("Stage {n}", { n: index + 1 }) })}
									draggable
									onDragStart={(event) => {
										event.dataTransfer.effectAllowed = "move";
										event.dataTransfer.setData("text/plain", stage.id);
										setDragging(index);
									}}
									onDragEnd={() => {
										setDragging(null);
										setOver(null);
									}}
									onClick={() => edit.onSelect(stage.id)}
								>
									{body}
								</button>
							)}
							{arrow(index + 1)}
						</li>
					);
				})}
				<li className="flow-cell flow-end-cell" style={{ gridColumn: columns, gridRow: laid.doneRow + 1 }}>
					<span data-flow="done" className="flow-terminal done">
						<Flag size={13} aria-hidden="true" />
						{t("Done")}
					</span>
				</li>
				{back.map((edge) => (
					<li
						key={edge.stage.id}
						className="flow-back"
						data-back={edge.stage.id}
						style={{ gridColumn: `${edge.to + 1} / ${edge.from + 2}`, gridRow: laid.rows + edge.row + 1, "--span": edge.from - edge.to + 1, "--depth": edge.row } as CSSProperties}
					>
						{/* On a branching workflow the lane only keeps the room: its line is drawn with the others, from card to card. */}
						{!branched && (
							<>
								<span className="flow-back-line" aria-hidden="true" />
								<span className="flow-back-label">
									<Undo2 size={11} aria-hidden="true" />
									{t("{from} sends changes back to {to}", { from: edge.stage.name, to: edge.toName })}
								</span>
							</>
						)}
					</li>
				))}
			</ol>
			{lines !== null && (
				<>
					<svg className="flow-lines" width={lines.width} height={lines.height} aria-hidden="true">
						{lines.paths.map((line) => (
							<path key={line.key} d={line.d} className={line.back === true ? "back" : undefined} />
						))}
					</svg>
					{lines.backs.map((label) => (
						<span key={label.key} className="flow-back-way" style={{ left: label.x, top: label.y }}>
							<Undo2 size={11} aria-hidden="true" />
							{label.text}
						</span>
					))}
					{lines.labels.map((label) =>
						edit === undefined ? (
							<span key={label.key} className="flow-way" style={{ left: label.x, top: label.y }} title={label.text}>
								{label.text}
							</span>
						) : (
							<button
								key={label.key}
								type="button"
								className="flow-way"
								style={{ left: label.x, top: label.y }}
								title={t("Change where {stage} goes next", { stage: stages.find((stage) => stage.id === label.from)?.name || t("Untitled stage") })}
								onClick={() => edit.onSelect(label.from)}
							>
								{label.text}
							</button>
						),
					)}
				</>
			)}
			</div>
		</div>
	);
}

type Back = { from: string; to: string; text: string };
type Label = { key: string; from: string; x: number; y: number; text: string };
type Lines = { width: number; height: number; paths: { key: string; d: string; back?: boolean }[]; labels: Label[]; backs: Label[] };

/**
 * The lines of a branching workflow, measured from where each stage was laid out, and again whenever the diagram or a card
 * changes size: a card growing, the window narrowing, or a stage added in the editor.
 */
function useLines(canvas: { current: HTMLDivElement | null }, laid: Layout | undefined, backs: Back[]): Lines | null {
	const [lines, setLines] = useState<Lines | null>(null);
	const edges = laid?.edges;
	const key = JSON.stringify([edges ?? null, backs]);
	useLayoutEffect(() => {
		const root = canvas.current;
		if (root === null || edges === undefined) {
			setLines(null);
			return;
		}
		const measure = () => setLines(draw(root, edges, backs));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(root);
		for (const card of root.querySelectorAll("[data-flow]")) observer.observe(card);
		return () => observer.disconnect();
		// The edges are compared by their key, so new arrays with the same lines don't measure again.
	}, [key, canvas]);
	return lines;
}

type Box = { id: string; left: number; right: number; top: number; bottom: number; y: number };
type Point = [number, number];

/** A square line through points with its corners rounded, and an arrowhead at its end pointing the way it comes in. */
function route(points: Point[], radius = 9): string {
	const clean = points.filter((point, i) => {
		const before = points[i - 1];
		return before === undefined || Math.abs(point[0] - before[0]) > 0.5 || Math.abs(point[1] - before[1]) > 0.5;
	});
	const first = clean[0];
	const end = clean[clean.length - 1];
	if (first === undefined || end === undefined) return "";
	let d = `M${first[0]} ${first[1]}`;
	for (let i = 1; i < clean.length - 1; i++) {
		const [px, py] = clean[i - 1] as Point;
		const [x, y] = clean[i] as Point;
		const [nx, ny] = clean[i + 1] as Point;
		const r = Math.min(radius, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
		d += ` L${x - Math.sign(x - px) * r} ${y - Math.sign(y - py) * r} Q${x} ${y} ${x + Math.sign(nx - x) * r} ${y + Math.sign(ny - y) * r}`;
	}
	d += ` L${end[0]} ${end[1]}`;
	const before = clean[clean.length - 2] ?? end;
	const dx = Math.sign(end[0] - before[0]);
	const dy = Math.sign(end[1] - before[1]);
	// The arrowhead's two arms: back from the tip, one to each side of the way it comes in.
	const arm = (side: number): Point => [end[0] - dx * 6 + dy * 4 * side, end[1] - dy * 6 - dx * 4 * side];
	const [l, r] = [arm(1), arm(-1)];
	return `${d} M${l[0]} ${l[1]} L${end[0]} ${end[1]} L${r[0]} ${r[1]}`;
}

/**
 * Routes each line square, in the gaps, around the stages. A split forks just after its stage, so each way's label sits on its
 * own line; a join meets just before its stage; a way that would run through a stage goes along the gap above or below it.
 * Ways back leave from under their stage, run along their own lane under every stage, and come up under the earlier one;
 * where another stage is underneath, they go down the gap beside it instead. Bends happen only in the gaps between columns
 * and rows, which hold no stage, so a line never runs through a card.
 */
function draw(root: HTMLElement, edges: Edge[], backs: Back[]): Lines {
	const box = root.getBoundingClientRect();
	const grid = root.querySelector(".flow-grid");
	const gap = (grid === null ? 0 : Number.parseFloat(getComputedStyle(grid).columnGap)) || 40;
	const boxes = new Map<string, Box>();
	for (const element of root.querySelectorAll<HTMLElement>("[data-flow]")) {
		const rect = element.getBoundingClientRect();
		const head = element.querySelector(".flow-node-head")?.getBoundingClientRect() ?? rect;
		const id = element.dataset.flow ?? "";
		boxes.set(id, { id, left: rect.left - box.left, right: rect.right - box.left, top: rect.top - box.top, bottom: rect.bottom - box.top, y: head.top + head.height / 2 - box.top });
	}
	const all = [...boxes.values()];
	const pad = 6;
	const fork = 14;
	// Whether a level run at y from x1 to x2 would cross a stage other than its two ends.
	const blocked = (y: number, x1: number, x2: number, ends: string[]) => all.some((other) => !ends.includes(other.id) && other.left < x2 && other.right > x1 && y > other.top - pad && y < other.bottom + pad);
	const paths: Lines["paths"] = [];
	const labels: Label[] = [];
	for (const edge of edges) {
		const a = boxes.get(edge.from);
		const b = boxes.get(edge.to);
		if (a === undefined || b === undefined) continue;
		const ends = [a.id, b.id];
		const x1 = a.right + 2;
		const x2 = b.left - 2;
		const near = x1 + Math.min(fork, (x2 - x1) / 2);
		const far = x2 - Math.min(fork, (x2 - x1) / 2);
		let run: number;
		let points: Point[];
		if (Math.abs(a.y - b.y) < 8 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 12 && !blocked(b.y, x1, x2, ends)) {
			// Nearly level, as into done, whose pill is shorter than a card's head: one straight line at the next one's height.
			run = b.y;
			points = [[x1, b.y], [x2, b.y]];
		} else if (!blocked(b.y, near, x2, ends) && (edge.when !== undefined || blocked(a.y, x1, far, ends))) {
			run = b.y;
			points = [[x1, a.y], [near, a.y], [near, b.y], [x2, b.y]];
		} else if (edge.when === undefined && !blocked(a.y, x1, far, ends)) {
			// A join keeps its stage's row and meets the others just before the next stage.
			run = a.y;
			points = [[x1, a.y], [far, a.y], [far, b.y], [x2, b.y]];
		} else {
			// Both rows are blocked: along the gap above or below a stage in the way, whichever is clear and nearest the middle.
			const between = all.filter((other) => !ends.includes(other.id) && other.left < far && other.right > near);
			const middle = (a.y + b.y) / 2;
			const channels = between
				.flatMap((other) => [other.bottom + pad + 2, other.top - pad - 2])
				.filter((y) => y > 2 && !blocked(y, near, far, ends))
				.sort((p, q) => Math.abs(p - middle) - Math.abs(q - middle));
			run = channels[0] ?? Math.max(a.y, ...between.map((other) => other.bottom)) + pad + 2;
			points = [[x1, a.y], [near, a.y], [near, run], [far, run], [far, b.y], [x2, b.y]];
		}
		paths.push({ key: `${edge.from}>${edge.to}`, d: route(points) });
		// A way's label sits in the gap right after its stage, past the fork, on the row its line runs along.
		if (edge.when !== undefined) labels.push({ key: `${edge.from}>${edge.to}`, from: edge.from, x: (near + x1 + Math.min(x2 - x1, gap)) / 2, y: run, text: edge.when });
	}
	const lanes: Label[] = [];
	for (const back of backs) {
		const a = boxes.get(back.from);
		const b = boxes.get(back.to);
		const lane = root.querySelector<HTMLElement>(`[data-back="${CSS.escape(back.from)}"]`)?.getBoundingClientRect();
		if (a === undefined || b === undefined || lane === undefined) continue;
		const y = lane.top + lane.height / 2 - box.top;
		const ends = [a.id, b.id];
		// Straight down from under a stage's middle when nothing is below it, else down the gap beside it.
		const clear = (card: Box) => {
			const x = (card.left + card.right) / 2;
			return !all.some((other) => !ends.includes(other.id) && other.left < x && other.right > x && other.top > card.bottom && other.top < y);
		};
		const leave: Point[] = clear(a) ? [[(a.left + a.right) / 2, a.bottom + 2]] : [[a.left - 2, a.bottom - 16], [a.left - gap / 2, a.bottom - 16]];
		const reach: Point[] = clear(b) ? [[(b.left + b.right) / 2, b.bottom + 2]] : [[b.right + gap / 2, b.bottom - 16], [b.right + 2, b.bottom - 16]];
		const down = (leave[leave.length - 1] as Point)[0];
		const up = (reach[0] as Point)[0];
		paths.push({ key: `${back.from}<${back.to}`, d: route([...leave, [down, y], [up, y], ...reach]), back: true });
		lanes.push({ key: `${back.from}<${back.to}`, from: back.from, x: (down + up) / 2, y, text: back.text });
	}
	return { width: root.scrollWidth, height: root.scrollHeight, paths, labels, backs: lanes };
}
