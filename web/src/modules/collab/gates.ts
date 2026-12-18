import type { Condition, Way } from "./api.ts";
import type { OutputKind } from "./outputs.ts";

/**
 * A stage's gates as the workflow editor and the task page handle them. Collab checks every gate at each move (t10-collab's
 * docs/workflows.md, "Gates"); these repeat its save checks so the editor shows a problem before collab refuses it.
 */

/** An output a condition may name, as the editor knows it: its key, title, kind and, for a choice, its values. */
export type ConditionOutput = { key: string; title: string; kind: OutputKind; options?: string };

export const PRIORITY = "item.priority";
export const PRIORITIES = ["low", "normal", "high"] as const;
export const MIN_APPROVALS = 2;
export const MAX_APPROVALS = 5;

/** The choice values an editor's comma list holds. */
export const optionsOf = (options: string) =>
	options
		.split(/[,，]/)
		.map((option) => option.trim())
		.filter((option) => option !== "");

/** The outputs a condition may name: choice and yes/no ones with a key and title. */
export const conditionOutputs = (outputs: ConditionOutput[]) => outputs.filter((output) => output.title.trim() !== "" && (output.kind === "boolean" || (output.kind === "choice" && optionsOf(output.options ?? "").length > 0)));

/** The values a condition's field can hold, or none for a field it can't name. */
export function valuesOf(field: string, outputs: ConditionOutput[]): (string | boolean)[] {
	if (field === PRIORITY) return [...PRIORITIES];
	const output = conditionOutputs(outputs).find((each) => `output.${each.key}` === field);
	if (output === undefined) return [];
	return output.kind === "boolean" ? [true, false] : optionsOf(output.options ?? "");
}

type Translate = (text: string, values?: Record<string, string | number>) => string;

/** A value as a person reads it: yes or no, a priority's name, or the value. */
export function valueText(value: string | number | boolean, t: Translate): string {
	if (value === true) return t("yes");
	if (value === false) return t("no");
	if (value === "low" || value === "normal" || value === "high") return t(value === "low" ? "Low" : value === "normal" ? "Normal" : "High");
	return String(value);
}

/** A condition as a line label: "Kind is bug", "Priority is high or normal". */
export function conditionText(condition: Condition, outputs: { key: string; title: string }[], t: Translate): string {
	const field = condition.field === PRIORITY ? t("Priority") : (outputs.find((each) => `output.${each.key}` === condition.field)?.title ?? condition.field.replace(/^output\./, ""));
	return t("{field} is {values}", { field, values: condition.in.map((value) => valueText(value, t)).join(t(" or ")) });
}

/** A stage's ways with each checked one labelled by its condition and the fallback as "Otherwise", for the diagram's lines. */
export function labelledWays(ways: Way[], outputs: { key: string; title: string }[], t: Translate): Way[] {
	if (!ways.some((way) => way.if !== undefined)) return ways;
	return ways.map((way) => ({ ...way, when: way.if === undefined ? t("Otherwise") : conditionText(way.if, outputs, t) }));
}

/** What the editor needs of a stage to check its gates. */
export type GatedStage = {
	id: string;
	holders: string[];
	people_only: boolean;
	not_held_by: string[];
	approvals: number;
	pass_if: Condition[];
	next: Way[];
	outputs: ConditionOutput[];
};

const isAgent = (id: string) => id.startsWith("acc_");

/** The problems collab would answer `invalid_workflow` for in a stage's gates, as the editor says them. */
export function gateProblems(stage: GatedStage, t: Translate, name: (id: string) => string): string[] {
	const found: string[] = [];
	if (stage.people_only) {
		const agents = stage.holders.filter(isAgent);
		if (agents.length > 0) found.push(t("Only people hold this stage, but {names} is an agent", { names: agents.map(name).join(", ") }));
	}
	if (stage.approvals > 0 && (stage.approvals < MIN_APPROVALS || stage.approvals > MAX_APPROVALS)) found.push(t("Approvals needed is 2 to 5"));
	if (stage.approvals > 0 && !stage.people_only) found.push(t("Only a people-only stage needs several approvals"));
	if (stage.approvals > stage.holders.length) found.push(t("It needs {n} approvals but has {holders} holders", { n: stage.approvals, holders: stage.holders.length }));
	for (const condition of stage.pass_if) {
		const values = valuesOf(condition.field, stage.outputs);
		if (condition.field === PRIORITY || values.length === 0) found.push(t("Pass only when names an output this stage doesn't have"));
		else if (condition.in.length === 0) found.push(t("Choose which values let it pass"));
	}
	const checked = stage.next.filter((way) => way.if !== undefined);
	if (checked.length > 0) {
		if (stage.next.length - checked.length !== 1) found.push(t("With conditions on its ways, exactly one way is the Otherwise way"));
		for (const way of checked) if (way.if !== undefined && (way.if.in.length === 0 || valuesOf(way.if.field, stage.outputs).length === 0)) found.push(t("Choose a field and its values for each condition"));
	}
	return found;
}

/** Whether every holder of a stage also holds one of the stages it's kept apart from, so most tasks would go to the lead. */
export function separationStarves(stage: Pick<GatedStage, "holders" | "not_held_by">, stages: Pick<GatedStage, "id" | "holders">[]): boolean {
	if (stage.not_held_by.length === 0 || stage.holders.length === 0) return false;
	const apart = stages.filter((each) => stage.not_held_by.includes(each.id)).flatMap((each) => each.holders);
	return stage.holders.every((holder) => apart.includes(holder));
}

/**
 * Drops what no longer fits a stage's outputs once they change: a condition on an output that's gone or no longer a choice
 * or yes/no, and values an output no longer has. A way whose condition is dropped becomes a way its holder picks.
 */
export function pruneConditions(stage: { pass_if: Condition[]; next: Way[] }, outputs: ConditionOutput[]): { pass_if: Condition[]; next: Way[] } {
	const fit = (condition: Condition): Condition | undefined => {
		const values = valuesOf(condition.field, outputs);
		const kept = condition.in.filter((value) => values.includes(value as string | boolean));
		return kept.length === 0 ? undefined : { ...condition, in: kept };
	};
	return {
		pass_if: stage.pass_if.flatMap((condition) => {
			const kept = condition.field === PRIORITY ? undefined : fit(condition);
			return kept === undefined ? [] : [kept];
		}),
		next: stage.next.map((way) => {
			if (way.if === undefined) return way;
			const kept = fit(way.if);
			return kept === undefined ? { stage: way.stage, ...(way.when === undefined ? {} : { when: way.when }) } : { ...way, if: kept };
		}),
	};
}

/** The fields and values a `gate_failed` refusal names, from collab's "key must be a or b" message. */
export function gateFields(message: string): { key: string; values: string[] }[] {
	return [...message.matchAll(/([a-z][a-z0-9_]*) must be (.+?)(?=, [a-z][a-z0-9_]* must be |: |$)/g)].map((match) => ({ key: match[1] as string, values: (match[2] as string).split(" or ") }));
}

/** What a gate's refusal of a pass says to the person who tried it, with each output by its title. */
export function gateMessage(code: string, message: string, titles: Record<string, string>, t: Translate): string {
	switch (code) {
		case "gate_failed": {
			const fields = gateFields(message).map((field) =>
				t("{field} is {values}", { field: titles[field.key] ?? field.key, values: field.values.map((value) => valueText(value === "true" ? true : value === "false" ? false : value, t)).join(t(" or ")) }),
			);
			return t("This stage passes only when {conditions}. Fix it and pass again, or send it back.", { conditions: fields.join(", ") });
		}
		case "people_only":
			return t("Only people may pass or skip this stage.");
		case "separation_of_duties":
			return t("You did a stage this one is kept apart from, so someone else must do it.");
		case "way_mismatch":
			return t("This stage's conditions pick another way: pass without choosing one.");
		case "already_approved":
			return t("You've already approved this task.");
		default:
			return message;
	}
}

/** What the editor needs of a stage to check its code events. */
export type CodeEventStage = { code_events: string[]; outputs: { required: boolean }[]; approvals: number; pass_if: Condition[]; next: Way[]; on_changes: string };

/**
 * The problems collab would answer `invalid_workflow` for in a stage's code events (t10-collab's docs/code-host.md): a merge
 * passes with no output and no approver, so the stage owes no required output, approvals or pass conditions, and its ways are
 * one or checked; a failed check sends the task back, so the stage has somewhere to send it.
 */
export function codeEventProblems(stage: CodeEventStage, t: Translate): string[] {
	const found: string[] = [];
	if (stage.code_events.includes("merged")) {
		if (stage.outputs.some((each) => each.required)) found.push(t("A merge passes with no outputs, so this stage can't require any"));
		if (stage.approvals > 0) found.push(t("A merge is one pass, so this stage can't need several approvals"));
		if (stage.pass_if.length > 0) found.push(t("A merge passes with no outputs, so this stage can't pass only on its outputs' values"));
		if (stage.next.length > 1 && !stage.next.some((way) => way.if !== undefined)) found.push(t("A merge can't choose a way: give the ways conditions, or keep one"));
	}
	if (stage.code_events.includes("checks_failed") && stage.on_changes === "") found.push(t("A failed check sends the task back, so choose where changes go back to"));
	return found;
}
