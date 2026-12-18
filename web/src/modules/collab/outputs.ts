import type { OutputField, Stage, StageOutputs } from "./api.ts";

/**
 * Stage outputs as the workflow editor and the pass form handle them. Collab checks them on save and on each pass (t10-collab's
 * docs/workflows.md, "What a stage hands on"); `checkWorkflow` repeats its shape checks so a form or a template can't send one
 * collab would refuse.
 */

/** How the editor offers a field: choice is a string with a set of values. */
export type OutputKind = "string" | "choice" | "number" | "boolean" | "link";
export type OutputDraft = { key: string; title: string; kind: OutputKind; options: string; required: boolean };

export const MAX_OUTPUTS = 12;
const KEY = /^[a-z][a-z0-9_]{0,62}$/;

/** A field key from its title: lowercase words joined by _, or field_<n> for a title with no Latin letters, such as 测试结果. */
export function keyOf(title: string, taken: string[]): string {
	let key = title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^[^a-z]+|_+$/g, "")
		.slice(0, 40);
	if (!KEY.test(key)) key = "field";
	let candidate = key;
	for (let n = 2; taken.includes(candidate); n++) candidate = `${key}_${n}`;
	return candidate;
}

export function draftOutputs(outputs: StageOutputs | undefined): OutputDraft[] {
	if (outputs === undefined) return [];
	const order = outputs.order.length > 0 ? outputs.order : Object.keys(outputs.properties);
	return order.flatMap((key) => {
		const field = outputs.properties[key];
		if (field === undefined) return [];
		const kind: OutputKind = field.type === "link" ? "link" : field.type === "boolean" ? "boolean" : field.type === "integer" || field.type === "number" ? "number" : field.enum !== undefined ? "choice" : "string";
		return [{ key, title: field.title ?? key, kind, options: (field.enum ?? []).join(", "), required: outputs.required.includes(key) }];
	});
}

/** What the editor saves: undefined when the stage owes nothing. */
export function toStageOutputs(drafts: OutputDraft[]): StageOutputs | undefined {
	const kept = drafts.filter((draft) => draft.title.trim() !== "");
	if (kept.length === 0) return undefined;
	const properties: Record<string, OutputField> = {};
	for (const draft of kept) {
		const title = draft.title.trim();
		switch (draft.kind) {
			case "choice":
				properties[draft.key] = { type: "string", title, enum: draft.options.split(/[,，]/).map((option) => option.trim()).filter((option) => option !== "") };
				break;
			case "number":
				properties[draft.key] = { type: "number", title };
				break;
			default:
				properties[draft.key] = { type: draft.kind, title };
		}
	}
	return { type: "object", properties, order: kept.map((draft) => draft.key), required: kept.filter((draft) => draft.required).map((draft) => draft.key) };
}

/** The problems collab would answer `invalid_workflow` or `invalid_request` for, by stage name; empty when it would save. */
export function checkWorkflow(stages: (Pick<Stage, "name" | "outputs" | "on_changes" | "id" | "skip_when"> & Partial<Pick<Stage, "code_events" | "approvals" | "pass_if" | "next">>)[]): string[] {
	const problems: string[] = [];
	if (stages.length === 0 || stages.length > 12) problems.push("a workflow has 1 to 12 stages");
	const seen = new Set<string>();
	stages.forEach((stage, index) => {
		if (stage.name.trim() === "" || stage.name.length > 60) problems.push(`stage ${index + 1} needs a name of at most 60 characters`);
		if (index === 0 && (stage.skip_when ?? "") !== "") problems.push("the first stage can't be skipped");
		if (stage.on_changes !== undefined && stage.on_changes !== "" && !seen.has(stage.on_changes)) problems.push(`${stage.name}: changes go back only to an earlier stage`);
		if (stage.id !== undefined) seen.add(stage.id);
		const events = stage.code_events ?? [];
		if (events.includes("merged")) {
			if ((stage.outputs?.required.length ?? 0) > 0 || (stage.approvals ?? 0) > 0 || (stage.pass_if ?? []).length > 0) problems.push(`${stage.name}: a stage taking merged owes no required outputs, approvals or pass_if`);
			if ((stage.next ?? []).length > 1 && !(stage.next ?? []).some((way) => way.if !== undefined)) problems.push(`${stage.name}: a stage taking merged has one way or checked ways`);
		}
		if (events.includes("checks_failed") && (stage.on_changes ?? "") === "") problems.push(`${stage.name}: a stage taking checks_failed needs on_changes`);
		const outputs = stage.outputs;
		if (outputs === undefined) return;
		const keys = Object.keys(outputs.properties);
		if (keys.length > MAX_OUTPUTS) problems.push(`${stage.name}: at most ${MAX_OUTPUTS} outputs`);
		if ([...outputs.order].sort().join() !== [...keys].sort().join()) problems.push(`${stage.name}: order must name each output once`);
		for (const key of keys) {
			const field = outputs.properties[key] as OutputField;
			if (!KEY.test(key)) problems.push(`${stage.name}: ${key} isn't a field key`);
			if (!["string", "integer", "number", "boolean", "link"].includes(field.type)) problems.push(`${stage.name}: ${key} has an unknown kind`);
			if (field.title !== undefined && (field.title.trim() === "" || field.title.length > 100)) problems.push(`${stage.name}: ${key} needs a title of at most 100 characters`);
			if (field.type === "link" && field.enum !== undefined) problems.push(`${stage.name}: ${key}, a link, takes no values`);
			if (field.enum !== undefined && field.enum.length === 0) problems.push(`${stage.name}: ${key} needs at least one value`);
		}
		if (outputs.required.some((key) => !keys.includes(key)) || new Set(outputs.required).size !== outputs.required.length) problems.push(`${stage.name}: required must name each output once`);
	});
	return problems;
}

/** The pass form's values as the output collab takes: numbers as numbers, an empty field left out. */
export function formOutput(outputs: StageOutputs, values: Record<string, string>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const key of outputs.order) {
		const field = outputs.properties[key];
		const value = (values[key] ?? "").trim();
		if (field === undefined || value === "") continue;
		if (field.type === "number" || field.type === "integer") out[key] = Number(value);
		else if (field.type === "boolean") out[key] = value === "true";
		else out[key] = value;
	}
	return out;
}

/** An output's value as a reader sees it: a link's title or URL, anything else as written. */
export function shownValue(value: unknown): { text: string; url?: string } {
	if (typeof value === "object" && value !== null && typeof (value as { url?: unknown }).url === "string") {
		const link = value as { url: string; title?: string };
		return { text: link.title !== undefined && link.title !== "" ? link.title : link.url, url: link.url.startsWith("https://") ? link.url : undefined };
	}
	return { text: String(value) };
}
