import { describe, expect, it } from "vitest";
import type { Signal, SignalKind, Trigger } from "./api.ts";
import { kindFrom } from "./Triggers.tsx";
import { conditionValue, eventTitle, findingCount, findingGroups, kindFields, kindName, latestText, matchText, originText, reasonText, recentText, signalActor, signalEventText, signalTitle, sourceText, taskText, webhookURL } from "./signals.ts";

const t = (text: string, values?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? ""));

const vulnerable: SignalKind = {
	name: "vulnerable_dependency",
	title: "Vulnerable dependency",
	report_when: "a dependency you read has a known vulnerability",
	fields: { properties: { package: { type: "string", title: "Package" }, severity: { type: "string", title: "Severity", enum: ["low", "high"] } }, required: ["package"], order: ["severity", "package"] },
	key_fields: ["package"],
	open_to_org: false,
};
const hooks = [{ id: "sh_1", name: "Sentry" }];
const trigger = (patch: Partial<Trigger>): Trigger => ({ id: "trg_1", work_group_id: "lst_1", position: 1, name: "Fix", source_kind: "report", source: "vulnerable_dependency", match: [], title: "", stage: "", priority: "normal", mode: "start", per_day: 20, state: "active", recent: [], ...patch });
const signal = (patch: Partial<Signal>): Signal => ({ id: "sig_1", work_group_id: "lst_1", kind: "vulnerable_dependency", source: "report", source_id: "acc_1", summary: "lodash is vulnerable", fields: {}, depth: 0, state: "held", created_at: "2026-12-24T10:00:00Z", count: 1, latest_at: "2026-12-24T10:00:00Z", ...patch });

describe("a trigger in words", () => {
	it("says when it starts a task, by its source", () => {
		expect(sourceText(trigger({}), [vulnerable], hooks, t)).toBe("A teammate reports Vulnerable dependency");
		expect(sourceText(trigger({ source_kind: "hook", source: "sh_1" }), [vulnerable], hooks, t)).toBe("The webhook Sentry gets a delivery");
		expect(sourceText(trigger({ source_kind: "event", source: "sales:order.overdue" }), [], [], t)).toBe("sales: order.overdue happens in another app");
		// A kind the work group no longer declares keeps its name.
		expect(sourceText(trigger({ source: "gone" }), [vulnerable], hooks, t)).toBe("A teammate reports gone");
	});

	it("reads its match by the fields' titles", () => {
		expect(matchText(trigger({ match: [{ field: "severity", op: "eq", value: "high" }] }), [vulnerable], t)).toBe("Severity is high");
		expect(
			matchText(
				trigger({
					match: [
						{ field: "severity", op: "in", value: ["low", "high"] },
						{ field: "score", op: "gte", value: 7 },
					],
				}),
				[vulnerable],
				t,
			),
		).toBe("Severity is one of low, high, score is at least 7");
		expect(matchText(trigger({}), [vulnerable], t)).toBe("");
	});

	it("says what it does, where and how often", () => {
		const stage = (id: string) => (id === "stg_review" ? "Review" : "");
		expect(taskText(trigger({ stage: "stg_review" }), stage, t)).toBe("Starts a task · at Review · at most 20 a day");
		expect(taskText(trigger({ mode: "ask", per_day: 5 }), stage, t)).toBe("Asks an owner before starting a task · at most 5 a day");
		expect(taskText(trigger({ stage: "stg_gone" }), stage, t)).toBe("Starts a task · at a stage the workflow no longer has · at most 20 a day");
	});

	it("shows its latest outcome", () => {
		expect(latestText(trigger({}), t)).toBe("Nothing has matched yet");
		expect(latestText(trigger({ recent: [{ signal_id: "sig_1", source: "report", state: "started", at: "" }] }), t)).toBe("Started a task");
		expect(recentText({ state: "held", reason: "daily_limit" }, t)).toBe("Its rule reached its daily limit");
		expect(recentText({ state: "joined" }, t)).toBe("Joined an open task");
	});
});

describe("findings that wait", () => {
	it("say why", () => {
		expect(reasonText(undefined, "unhandled", t)).toBe("No rule matches it");
		expect(reasonText("ask", "held", t)).toBe("Its rule asks an owner first");
		expect(reasonText("chain", "held", t)).toBe("Agents' findings started three tasks in a row with no person acting");
		expect(reasonText("no_stage", "held", t)).toBe("Its rule's stage is gone from the workflow");
	});

	it("group by kind, the largest first, counting folded repeats", () => {
		const list = [signal({ id: "a", count: 1 }), signal({ id: "b", kind: "leaked_secret", count: 4 }), signal({ id: "c", count: 2 })];
		const groups = findingGroups(list);
		expect(groups.map((group) => [group.kind, group.count, group.signals.length])).toEqual([
			["leaked_secret", 4, 1],
			["vulnerable_dependency", 3, 2],
		]);
		expect(findingCount(list)).toBe(7);
	});

	it("are named by their kind, their webhook or their app's event", () => {
		expect(signalTitle(signal({}), [vulnerable], hooks)).toBe("Vulnerable dependency");
		expect(signalTitle(signal({ source: "hook", source_id: "sh_1", kind: "sh_1" }), [vulnerable], hooks)).toBe("Sentry");
		// A webhook in t10's shape sends a kind's signals.
		expect(signalTitle(signal({ source: "hook", source_id: "sh_1" }), [vulnerable], hooks)).toBe("Vulnerable dependency");
		expect(signalTitle(signal({ source: "event", kind: "sales:order.overdue" }), [], [])).toBe("sales: order.overdue");
		expect(eventTitle("odd")).toBe("odd");
	});
});

describe("a task a signal started", () => {
	const name = (id: string) => ({ acc_1: "Reviewer", carol: "Carol" })[id] ?? id;
	it("says where it came from", () => {
		expect(originText({ signal_id: "s", kind: "vulnerable_dependency", source: "report", by: "acc_1", at: "" }, name, "Refund limit", t)).toBe("Started from a finding by Reviewer, while working on Refund limit");
		// A reader who can't read the item it came from isn't told its title.
		expect(originText({ signal_id: "s", kind: "vulnerable_dependency", source: "report", by: "acc_1", at: "" }, name, undefined, t)).toBe("Started from a finding by Reviewer");
		expect(originText({ signal_id: "s", kind: "sh_1", source: "hook", by: "sh_1", started_by: "carol", at: "" }, name, undefined, t)).toBe("Started by a webhook's delivery · Carol started it");
		expect(originText({ signal_id: "s", kind: "sales:order.overdue", source: "event", by: "evt_1", at: "" }, name, undefined, t)).toBe("Started by sales: order.overdue in another app");
	});

	it("reads its signals in the Activity", () => {
		expect(signalEventText({ kind: "signal.reported", detail: { signal_kind: "vulnerable_dependency", outcome: "started" } }, t)).toBe("Reported a finding (vulnerable_dependency): it started a task");
		expect(signalEventText({ kind: "signal.reported", detail: { signal_kind: "k", outcome: "unhandled" } }, t)).toBe("Reported a finding (k): no rule matched it");
		expect(signalEventText({ kind: "signal.joined", detail: { signal_kind: "k", signal_source: "hook" } }, t)).toBe("Another signal about this arrived (k)");
		expect(signalEventText({ kind: "item.created", detail: { origin: "signal", signal_kind: "k" } }, t)).toBe("Started the task from a signal (k)");
		expect(signalEventText({ kind: "item.created", detail: {} }, t)).toBeUndefined();
		expect(signalEventText({ kind: "comment.added", detail: {} }, t)).toBeUndefined();
	});

	it("names a trigger, a webhook and t10 where no person acted", () => {
		expect(signalActor("trg_1", t)).toBe("A rule");
		expect(signalActor("sh_1", t)).toBe("A webhook");
		expect(signalActor("system:sweep", t)).toBe("t10");
		expect(signalActor("carol", t)).toBeUndefined();
	});
});

describe("the trigger editor's values", () => {
	it("lists a kind's fields in its owners' order", () => {
		expect(kindFields(vulnerable).map((each) => [each.key, each.required])).toEqual([
			["severity", false],
			["package", true],
		]);
		expect(kindFields(undefined)).toEqual([]);
	});

	it("makes a kind's name from its title", () => {
		expect(kindName("Vulnerable dependency")).toBe("vulnerable_dependency");
		expect(kindName("  3rd-party outage! ")).toBe("k_3rd_party_outage");
		expect(kindName("漏洞")).toBe("");
	});

	it("writes a condition's value as collab compares it", () => {
		expect(conditionValue("eq", " high ", "string")).toBe("high");
		expect(conditionValue("gte", "7", "integer")).toBe(7);
		expect(conditionValue("in", "low, high", "string")).toEqual(["low", "high"]);
		expect(conditionValue("eq", "true", "boolean")).toBe(true);
	});

	it("gives a webhook's address at Workbench's public address", () => {
		expect(webhookURL({ path: "/hooks/v1/signals/sh_1" }, "https://t10.example.com/")).toBe("https://t10.example.com/hooks/v1/signals/sh_1");
	});
});

describe("a kind made in the rule editor", () => {
	const row = (patch: Partial<Parameters<typeof kindFrom>[2][number]>) => ({ key: "", title: "", type: "string" as const, choices: "", required: false, isKey: false, ...patch });
	it("is what collab takes: named from its title, with its fields in order", () => {
		expect(kindFrom("Vulnerable dependency", " a dependency has a known vulnerability ", [row({ title: "Package", required: true, isKey: true }), row({ title: "Severity", choices: "low, high" }), row({})])).toEqual({
			name: "vulnerable_dependency",
			title: "Vulnerable dependency",
			report_when: "a dependency has a known vulnerability",
			fields: { properties: { package: { type: "string", title: "Package" }, severity: { type: "string", title: "Severity", enum: ["low", "high"] } }, required: ["package"], order: ["package", "severity"] },
			key_fields: ["package"],
			open_to_org: false,
		});
	});
	it("isn't made without a usable name, or with two fields of one name", () => {
		expect(kindFrom("", "", [])).toBeUndefined();
		expect(kindFrom("Outage", "", [row({ title: "Service" }), row({ title: "service" })])).toBeUndefined();
	});
});
