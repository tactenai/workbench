import type { HoldReason, ItemOrigin, KindField, RecentSignal, Signal, SignalHook, SignalKind, Trigger, TriggerCondition } from "./api.ts";

/**
 * Signals and triggers in words (t10-collab's docs/signals.md): what starts a task, what a signal did, and why one waits.
 * A work group's triggers are its own; a person's Automations run their assistant on a schedule. The two read differently
 * on purpose.
 */
type Translate = (text: string, values?: Record<string, string | number>) => string;

/** A webhook's address: Workbench's public address, where the sender reaches it, followed by the webhook's path. */
export const webhookURL = (hook: Pick<SignalHook, "path">, origin = window.location.origin) => origin.replace(/\/+$/, "") + hook.path;

/** Who a signal's record names when no person or agent made it: a trigger, a webhook, or t10 itself. */
export function signalActor(actor: string, t: Translate): string | undefined {
	if (actor.startsWith("trg_")) return t("A rule");
	if (actor.startsWith("sh_")) return t("A webhook");
	if (actor === "system:sweep") return "t10";
	return undefined;
}

/** A kind's title, or its name when the work group no longer declares it. */
export const kindTitle = (name: string, kinds: SignalKind[]) => kinds.find((kind) => kind.name === name)?.title ?? name;

/** Another module's event as people read it: "sales: order.overdue". */
export function eventTitle(source: string): string {
	const [module = "", ...kind] = source.split(":");
	return kind.length === 0 ? source : `${module}: ${kind.join(":")}`;
}

/** What a signal is called: its kind's title, its webhook's name, or its module's event. */
export function signalTitle(signal: Pick<Signal, "kind" | "source" | "source_id">, kinds: SignalKind[], hooks: Pick<SignalHook, "id" | "name">[]): string {
	if (signal.source === "event") return eventTitle(signal.kind);
	if (signal.source === "hook" && signal.kind === signal.source_id) return hooks.find((hook) => hook.id === signal.source_id)?.name ?? signal.kind;
	return kindTitle(signal.kind, kinds);
}

/** When a trigger starts a task: "A teammate reports Vulnerable dependency". */
export function sourceText(trigger: Pick<Trigger, "source_kind" | "source">, kinds: SignalKind[], hooks: Pick<SignalHook, "id" | "name">[], t: Translate): string {
	switch (trigger.source_kind) {
		case "report":
			return t("A teammate reports {kind}", { kind: kindTitle(trigger.source, kinds) });
		case "hook":
			return t("The webhook {name} gets a delivery", { name: hooks.find((hook) => hook.id === trigger.source)?.name ?? trigger.source });
		default:
			return t("{event} happens in another app", { event: eventTitle(trigger.source) });
	}
}

const show = (value: unknown) => (Array.isArray(value) ? value.map(String).join(", ") : String(value));

/** One condition in words: "Severity is high". */
export function conditionText(condition: TriggerCondition, fields: Record<string, KindField> | undefined, t: Translate): string {
	const field = fields?.[condition.field]?.title ?? condition.field;
	switch (condition.op) {
		case "in":
			return t("{field} is one of {values}", { field, values: show(condition.value) });
		case "gte":
			return t("{field} is at least {value}", { field, value: show(condition.value) });
		case "lte":
			return t("{field} is at most {value}", { field, value: show(condition.value) });
		default:
			return t("{field} is {value}", { field, value: show(condition.value) });
	}
}

/** A trigger's match in words, or nothing when it takes every signal of its source. */
export function matchText(trigger: Pick<Trigger, "source_kind" | "source" | "match">, kinds: SignalKind[], t: Translate): string {
	const fields = kinds.find((kind) => kind.name === trigger.source)?.fields.properties;
	return trigger.match.map((condition) => conditionText(condition, fields, t)).join(t(", "));
}

/** What a trigger does with a match: starts a task at a stage, or asks first, with its daily limit. */
export function taskText(trigger: Pick<Trigger, "mode" | "stage" | "per_day">, stageName: (id: string) => string, t: Translate): string {
	const stage = trigger.stage === "" ? "" : stageName(trigger.stage);
	const where = trigger.stage !== "" && stage === "" ? t("at a stage the workflow no longer has") : stage === "" ? "" : t("at {stage}", { stage });
	const what = trigger.mode === "ask" ? t("Asks an owner before starting a task") : t("Starts a task");
	return [what, where, t("at most {n} a day", { n: trigger.per_day })].filter((part) => part !== "").join(" · ");
}

/** Why a signal waits, in words. */
export function reasonText(reason: HoldReason | undefined, state: Signal["state"], t: Translate): string {
	if (state === "unhandled") return t("No rule matches it");
	switch (reason) {
		case "ask":
			return t("Its rule asks an owner first");
		case "daily_limit":
			return t("Its rule reached its daily limit");
		case "chain":
			return t("Agents' findings started three tasks in a row with no person acting");
		case "no_stage":
			return t("Its rule's stage is gone from the workflow");
		case "repeat":
			return t("A repeat of one that already waits");
		case "error":
			return t("Its task couldn't be started");
		default:
			return t("Waiting for an owner");
	}
}

/** What became of a signal a trigger matched or a webhook brought. */
export function recentText(recent: Pick<RecentSignal, "state" | "reason">, t: Translate): string {
	switch (recent.state) {
		case "started":
			return t("Started a task");
		case "starting":
			return t("Starting a task");
		case "joined":
			return t("Joined an open task");
		case "dismissed":
			return t("Dismissed");
		case "folded":
			return t("A repeat of one that already waits");
		default:
			return reasonText(recent.reason, recent.state, t);
	}
}

/** A trigger's latest outcome, for its row: what its newest signal did, or that it hasn't matched yet. */
export const latestText = (trigger: Pick<Trigger, "recent">, t: Translate) => (trigger.recent[0] === undefined ? t("Nothing has matched yet") : recentText(trigger.recent[0], t));

/** The waiting signals of a work group by kind, the kinds with most first, so all of a kind can be started or dismissed at once. */
export function findingGroups(signals: Signal[]): { kind: string; signals: Signal[]; count: number }[] {
	const groups = new Map<string, Signal[]>();
	for (const signal of signals) groups.set(signal.kind, [...(groups.get(signal.kind) ?? []), signal]);
	return [...groups.entries()]
		.map(([kind, list]) => ({ kind, signals: list, count: list.reduce((sum, signal) => sum + signal.count, 0) }))
		.sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
}

/** How many findings wait, counting the repeats folded into each. */
export const findingCount = (signals: Signal[]) => signals.reduce((sum, signal) => sum + signal.count, 0);

/** Where a task came from, under its title: who or what found it, and what they were working on. */
export function originText(origin: ItemOrigin, name: (id: string) => string, causeTitle: string | undefined, t: Translate): string {
	const by =
		origin.source === "report"
			? causeTitle === undefined
				? t("Started from a finding by {name}", { name: name(origin.by) })
				: t("Started from a finding by {name}, while working on {task}", { name: name(origin.by), task: causeTitle })
			: origin.source === "hook"
				? t("Started by a webhook's delivery")
				: t("Started by {event} in another app", { event: eventTitle(origin.kind) });
	return origin.started_by === undefined || origin.started_by === "" ? by : `${by} · ${t("{name} started it", { name: name(origin.started_by) })}`;
}

/** An Activity line for a signal's event, or nothing for any other event. */
export function signalEventText(event: { kind: string; detail: Record<string, unknown> }, t: Translate): string | undefined {
	const kind = typeof event.detail.signal_kind === "string" ? event.detail.signal_kind : "";
	switch (event.kind) {
		case "signal.reported": {
			const outcome = String(event.detail.outcome ?? "");
			const what = outcome === "started" ? t("it started a task") : outcome === "joined" ? t("it joined an open task") : outcome === "held" ? t("it waits for an owner") : t("no rule matched it");
			return t("Reported a finding ({kind}): {what}", { kind, what });
		}
		case "signal.joined":
			return event.detail.signal_source === "report" ? t("Reported the same finding again ({kind})", { kind }) : t("Another signal about this arrived ({kind})", { kind });
		case "signal.split":
			return t("Made a joined signal its own task");
		case "item.created":
			return event.detail.origin === "signal" ? t("Started the task from a signal ({kind})", { kind }) : undefined;
		default:
			return undefined;
	}
}

/** The fields of a kind in the order its owners gave. */
export function kindFields(kind: Pick<SignalKind, "fields"> | undefined): { key: string; field: KindField; required: boolean }[] {
	const properties = kind?.fields.properties ?? {};
	const order = [...(kind?.fields.order ?? []), ...Object.keys(properties)].filter((key, index, all) => key in properties && all.indexOf(key) === index);
	return order.map((key) => ({ key, field: properties[key] as KindField, required: (kind?.fields.required ?? []).includes(key) }));
}

/** A kind's name from its title, as collab takes it: lowercase letters, digits and underscores, starting with a letter. */
export function kindName(title: string): string {
	const name = title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.replace(/^([^a-z])/, "k_$1")
		.slice(0, 64);
	return name.length < 2 ? "" : name;
}

/** A condition's value as collab compares it: a number for a number field or a comparison, a list for "one of", else text. */
export function conditionValue(op: TriggerCondition["op"], text: string, type: string | undefined): unknown {
	const one = (raw: string): unknown => {
		const trimmed = raw.trim();
		if (type === "boolean") return trimmed === "true";
		if ((type === "number" || type === "integer" || op === "gte" || op === "lte") && trimmed !== "" && !Number.isNaN(Number(trimmed))) return Number(trimmed);
		return trimmed;
	};
	return op === "in" ? text.split(",").map(one).filter((value) => value !== "") : one(text);
}
