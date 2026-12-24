import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Pause, Pencil, Play, Plus, Trash2, Zap } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog, Segmented, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import {
	addTrigger,
	changeTrigger,
	type KindField,
	listSignalHooks,
	listSignalKinds,
	listTriggers,
	orderTriggers,
	putSignalKind,
	removeTrigger,
	type SignalHook,
	type SignalKind,
	type Tested,
	testTrigger,
	type Trigger,
	type TriggerCondition,
	type TriggerInput,
	type WorkGroup,
} from "./api.ts";
import { conditionValue, eventTitle, kindFields, kindName, latestText, matchText, reasonText, sourceText, taskText } from "./signals.ts";
import { usePeople } from "./usePeople.ts";

/** Collab's limits: t10-collab's docs/signals.md. */
const MAX_TRIGGERS = 20;
const MAX_CONDITIONS = 5;

type Source = Trigger["source_kind"];

/**
 * "Start a task when…": the work group's triggers, for everyone on it to read and its owners to change. A trigger is the
 * work group's rule for what a signal starts: a teammate's finding, a webhook's delivery, or another app's event. The first
 * that matches wins, so owners can reorder them. (A person's Automations are something else: they run that person's
 * assistant on a schedule.)
 */
export function TriggersCard({ list, isOwner }: { list: WorkGroup; isOwner: boolean }) {
	const { t, describe } = useI18n();
	const { confirm } = useFeedback();
	const client = useQueryClient();
	const [editing, setEditing] = useState<Trigger | "new" | undefined>(undefined);
	const triggers = useQuery({ queryKey: ["triggers", list.id], queryFn: () => listTriggers(list.id), retry: false });
	const kinds = useQuery({ queryKey: ["signal-kinds", list.id], queryFn: () => listSignalKinds(list.id), retry: false });
	const hooks = useQuery({ queryKey: ["signal-hooks", list.id], queryFn: () => listSignalHooks(list.id), enabled: isOwner, retry: false });
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["triggers", list.id] });
		void client.invalidateQueries({ queryKey: ["signal-kinds", list.id] });
		void client.invalidateQueries({ queryKey: ["signals", list.id] });
	};
	const change = useMutation({ mutationFn: ({ id, body }: { id: string; body: TriggerInput }) => changeTrigger(list.id, id, body), onSuccess: refresh });
	const remove = useMutation({ mutationFn: (id: string) => removeTrigger(list.id, id), onSuccess: refresh });
	const order = useMutation({ mutationFn: (ids: string[]) => orderTriggers(list.id, ids), onSuccess: refresh });
	const all = triggers.data?.triggers ?? [];
	const stageName = (id: string) => list.workflow?.stages.find((stage) => stage.id === id)?.name ?? "";
	const move = (index: number, by: number) => {
		const ids = all.map((trigger) => trigger.id);
		const [moved] = ids.splice(index, 1);
		if (moved === undefined) return;
		ids.splice(index + by, 0, moved);
		order.mutate(ids);
	};
	const askRemove = async (trigger: Trigger) => {
		if (await confirm({ title: t("Remove {name}?", { name: trigger.name }), body: t("Signals it would have matched are kept under Findings, for an owner to start by hand."), action: t("Remove"), danger: true })) remove.mutate(trigger.id);
	};
	if (!isOwner && all.length === 0) return null;
	const failure = change.error ?? remove.error ?? order.error ?? triggers.error;
	return (
		<section className="code-host triggers" aria-label={t("Start a task when…")}>
			<h2>
				<Zap size={16} aria-hidden="true" />
				{t("Start a task when…")}
			</h2>
			<p className="quiet">{t("A teammate's finding, a webhook's delivery or another app's event can start a task on this work group. The first rule that matches wins.")}</p>
			{all.length === 0 && <p className="quiet small">{t("No rules yet: tasks start only when someone adds them.")}</p>}
			<ol className="trigger-list">
				{all.map((trigger, index) => (
					<li key={trigger.id} className={`code-host-hook trigger${trigger.state === "paused" ? " paused" : ""}`} data-testid="trigger">
						<div className="code-host-hook-head">
							<strong>{trigger.name}</strong>
							{trigger.state === "paused" && <span className="pill">{t("Paused")}</span>}
							{trigger.mode === "ask" && <span className="pill">{t("Asks first")}</span>}
							<span className="spacer" />
							{isOwner && (
								<>
									<button type="button" className="icon-button" title={t("Move up")} aria-label={t("Move {name} up", { name: trigger.name })} disabled={index === 0 || order.isPending} onClick={() => move(index, -1)}>
										<ArrowUp size={14} aria-hidden="true" />
									</button>
									<button type="button" className="icon-button" title={t("Move down")} aria-label={t("Move {name} down", { name: trigger.name })} disabled={index === all.length - 1 || order.isPending} onClick={() => move(index, 1)}>
										<ArrowDown size={14} aria-hidden="true" />
									</button>
									<button type="button" className="ghost small" disabled={change.isPending} onClick={() => change.mutate({ id: trigger.id, body: { state: trigger.state === "paused" ? "active" : "paused" } })}>
										{trigger.state === "paused" ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
										{t(trigger.state === "paused" ? "Resume" : "Pause")}
									</button>
									<button type="button" className="ghost small" onClick={() => setEditing(trigger)}>
										<Pencil size={14} aria-hidden="true" />
										{t("Edit")}
									</button>
									<button type="button" className="ghost small danger-text" disabled={remove.isPending} onClick={() => void askRemove(trigger)}>
										<Trash2 size={14} aria-hidden="true" />
										{t("Remove")}
									</button>
								</>
							)}
						</div>
						<p className="trigger-when">
							{sourceText(trigger, kinds.data ?? [], hooks.data ?? [], t)}
							{trigger.match.length > 0 && <span className="quiet"> · {matchText(trigger, kinds.data ?? [], t)}</span>}
						</p>
						<p className="quiet small">{taskText(trigger, stageName, t)}</p>
						<p className="quiet small" data-testid="trigger-latest">
							{t("Latest: {what}", { what: latestText(trigger, t) })}
						</p>
					</li>
				))}
			</ol>
			{isOwner && all.length < MAX_TRIGGERS && (
				<div>
					<button type="button" className="ghost small" onClick={() => setEditing("new")}>
						<Plus size={14} aria-hidden="true" />
						{t("Add a rule")}
					</button>
				</div>
			)}
			{failure !== null && (
				<p className="inline-error" role="alert">
					{describe(failure as Error)}
				</p>
			)}
			{editing !== undefined && (
				<TriggerEditor
					list={list}
					trigger={editing === "new" ? undefined : editing}
					kinds={kinds.data ?? []}
					hooks={hooks.data ?? []}
					events={triggers.data?.event_triggers ?? false}
					onClose={() => setEditing(undefined)}
					onSaved={() => {
						refresh();
					}}
				/>
			)}
		</section>
	);
}

type FieldDraft = { key: string; title: string; type: "string" | "number" | "boolean"; choices: string; required: boolean; isKey: boolean };
const emptyField = (): FieldDraft => ({ key: "", title: "", type: "string", choices: "", required: false, isKey: false });

/** A new kind as collab takes it, from the editor's rows. */
export function kindFrom(title: string, reportWhen: string, drafts: FieldDraft[]): SignalKind | undefined {
	const name = kindName(title);
	const rows = drafts.map((draft) => ({ ...draft, key: draft.key.trim() === "" ? kindName(draft.title) : draft.key.trim() })).filter((draft) => draft.title.trim() !== "" && draft.key !== "");
	if (name === "" || new Set(rows.map((row) => row.key)).size !== rows.length) return undefined;
	const properties: Record<string, KindField> = {};
	for (const row of rows) {
		const choices = row.choices.split(",").map((choice) => choice.trim()).filter((choice) => choice !== "");
		properties[row.key] = { type: row.type, title: row.title.trim(), ...(row.type === "string" && choices.length > 0 ? { enum: choices } : {}) };
	}
	return {
		name,
		title: title.trim(),
		report_when: reportWhen.trim(),
		fields: { properties, required: rows.filter((row) => row.required).map((row) => row.key), order: rows.map((row) => row.key) },
		key_fields: rows.filter((row) => row.isKey).map((row) => row.key),
		open_to_org: false,
	};
}

type ConditionDraft = { field: string; op: TriggerCondition["op"]; value: string };

/** One rule: what it listens for, which of those it takes, and the task it starts. Saved, it can be sent a test. */
function TriggerEditor({ list, trigger, kinds, hooks, events, onClose, onSaved }: { list: WorkGroup; trigger?: Trigger; kinds: SignalKind[]; hooks: SignalHook[]; events: boolean; onClose(): void; onSaved(): void }) {
	const { t, describe } = useI18n();
	const { config } = useWorkspace();
	const { name: nameOf } = usePeople();
	const stages = list.workflow?.stages ?? [];
	// What other apps on this deployment post, as their manifests say.
	const eventKinds = config.modules.filter((module) => module.id !== "collab").flatMap((module) => (module.trigger_events ?? []).map((kind) => `${module.id}:${kind}`));
	const [saved, setSaved] = useState<Trigger | undefined>(trigger);
	const [name, setName] = useState(trigger?.name ?? "");
	const [source, setSource] = useState<Source>(trigger?.source_kind ?? "report");
	const [kind, setKind] = useState(trigger?.source_kind === "report" ? trigger.source : (kinds[0]?.name ?? "new"));
	const [hook, setHook] = useState(trigger?.source_kind === "hook" ? trigger.source : (hooks[0]?.id ?? ""));
	const [event, setEvent] = useState(trigger?.source_kind === "event" ? trigger.source : (eventKinds[0] ?? ""));
	const [kindTitle, setKindTitle] = useState("");
	const [reportWhen, setReportWhen] = useState("");
	const [fields, setFields] = useState<FieldDraft[]>([emptyField()]);
	const [match, setMatch] = useState<ConditionDraft[]>((trigger?.match ?? []).map((condition) => ({ field: condition.field, op: condition.op, value: Array.isArray(condition.value) ? condition.value.join(", ") : String(condition.value) })));
	const [title, setTitle] = useState(trigger?.title ?? "");
	const [stage, setStage] = useState(trigger?.stage ?? "");
	const [priority, setPriority] = useState<Trigger["priority"]>(trigger?.priority ?? "normal");
	const [mode, setMode] = useState<Trigger["mode"]>(trigger?.mode ?? "start");
	const [perDay, setPerDay] = useState(String(trigger?.per_day ?? 20));
	const [sample, setSample] = useState<Record<string, string>>({});
	const [tested, setTested] = useState<Tested | undefined>(undefined);
	const makingKind = source === "report" && kind === "new";
	const chosen = makingKind ? kindFrom(kindTitle, reportWhen, fields) : kinds.find((each) => each.name === kind);
	const chosenFields = source === "report" ? kindFields(chosen) : [];
	const limit = Number(perDay);
	const sourceReady = source === "report" ? chosen !== undefined : source === "hook" ? hook !== "" : /^[a-z][a-z0-9_]*:[a-z][a-z0-9_.]*$/.test(event.trim());
	const ready = name.trim() !== "" && sourceReady && Number.isInteger(limit) && limit >= 1 && limit <= 200;
	const body = (): TriggerInput => ({
		name: name.trim(),
		source_kind: source,
		source: source === "report" ? (chosen?.name ?? "") : source === "hook" ? hook : event.trim(),
		match: source === "report" ? match.filter((row) => row.field !== "" && row.value.trim() !== "").map((row) => ({ field: row.field, op: row.op, value: conditionValue(row.op, row.value, chosen?.fields.properties?.[row.field]?.type) })) : [],
		title: title.trim(),
		stage,
		priority,
		mode,
		per_day: limit,
	});
	const save = useMutation({
		mutationFn: async () => {
			if (makingKind && chosen !== undefined) await putSignalKind(list.id, chosen);
			return saved === undefined ? addTrigger(list.id, body()) : changeTrigger(list.id, saved.id, body());
		},
		onSuccess: (out) => {
			setSaved(out);
			setTested(undefined);
			if (makingKind) setKind(out.source);
			onSaved();
		},
	});
	const test = useMutation({
		mutationFn: () => {
			const values: Record<string, unknown> = {};
			for (const each of chosenFields) {
				const raw = sample[each.key]?.trim() ?? "";
				if (raw !== "") values[each.key] = conditionValue("eq", raw, each.field.type);
			}
			return testTrigger(list.id, saved?.id ?? "", source === "hook" ? { payload: parseSample(sample.payload) } : { summary: sample.summary?.trim() || t("A sample finding"), fields: values });
		},
		onSuccess: setTested,
	});
	const heldWhy = reasonText(tested?.reason, "held", t);
	const placeholders = source === "report" ? ["{summary}", ...chosenFields.map((each) => `{${each.key}}`)] : source === "hook" ? ["{payload.issue.title}"] : ["{summary}"];
	return (
		<Dialog label={t(trigger === undefined ? "Add a rule" : "Edit the rule")} onClose={onClose} wide>
			<div className="trigger-editor">
				<label>
					{t("Name")}
					<input value={name} maxLength={100} placeholder={t("Such as: Fix vulnerable dependencies")} onChange={(e) => setName(e.target.value)} />
				</label>
				<fieldset>
					<legend>{t("Start a task when…")}</legend>
					<Segmented<Source>
						label={t("What it listens for")}
						value={source}
						options={[
							{ value: "report" as const, label: t("A teammate reports") },
							{ value: "hook" as const, label: t("A webhook arrives") },
							...(events ? [{ value: "event" as const, label: t("Another app's event") }] : []),
						]}
						onChange={(next) => {
							setSource(next);
							setTested(undefined);
						}}
					/>
					{source === "report" && (
						<>
							<label>
								{t("Kind of finding")}
								<select value={kind} onChange={(e) => setKind(e.target.value)}>
									{kinds.map((each) => (
										<option key={each.name} value={each.name}>
											{each.title}
										</option>
									))}
									<option value="new">{t("A new kind…")}</option>
								</select>
							</label>
							{makingKind ? (
								<div className="trigger-kind" data-testid="new-kind">
									<label>
										{t("What it's called")}
										<input value={kindTitle} maxLength={100} placeholder={t("Such as: Vulnerable dependency")} onChange={(e) => setKindTitle(e.target.value)} />
									</label>
									<label>
										{t("Teammates report it when…")}
										<input value={reportWhen} maxLength={300} placeholder={t("Such as: a dependency you read has a known vulnerability")} onChange={(e) => setReportWhen(e.target.value)} />
									</label>
									<p className="quiet small">{t("Agent teammates read this sentence to decide when to report. What they report is data: this rule, not the finding, says what the task is.")}</p>
									{fields.map((field, index) => (
										<div key={index} className="trigger-field">
											<input value={field.title} maxLength={100} placeholder={t("Field, such as Package")} aria-label={t("Field {n}", { n: index + 1 })} onChange={(e) => setFields(fields.map((each, i) => (i === index ? { ...each, title: e.target.value } : each)))} />
											<select value={field.type} aria-label={t("Type of field {n}", { n: index + 1 })} onChange={(e) => setFields(fields.map((each, i) => (i === index ? { ...each, type: e.target.value as FieldDraft["type"] } : each)))}>
												<option value="string">{t("Text")}</option>
												<option value="number">{t("Number")}</option>
												<option value="boolean">{t("Yes or no")}</option>
											</select>
											{field.type === "string" && <input value={field.choices} placeholder={t("Choices, with commas (optional)")} aria-label={t("Choices of field {n}", { n: index + 1 })} onChange={(e) => setFields(fields.map((each, i) => (i === index ? { ...each, choices: e.target.value } : each)))} />}
											<label className="check">
												<input type="checkbox" checked={field.required} onChange={(e) => setFields(fields.map((each, i) => (i === index ? { ...each, required: e.target.checked } : each)))} />
												{t("Required")}
											</label>
											<label className="check" title={t("Findings with the same value here are about the same thing: a second one joins the first one's task.")}>
												<input type="checkbox" checked={field.isKey} onChange={(e) => setFields(fields.map((each, i) => (i === index ? { ...each, isKey: e.target.checked } : each)))} />
												{t("Says what it's about")}
											</label>
										</div>
									))}
									{fields.length < 12 && (
										<button type="button" className="ghost small" onClick={() => setFields([...fields, emptyField()])}>
											<Plus size={14} aria-hidden="true" />
											{t("Add a field")}
										</button>
									)}
								</div>
							) : (
								chosen !== undefined && chosen.report_when !== "" && <p className="quiet small">{t("Teammates report it when {when}.", { when: chosen.report_when })}</p>
							)}
							{chosenFields.length > 0 && (
								<div className="trigger-match">
									<span>{t("Only when")}</span>
									{match.map((row, index) => (
										<div key={index} className="trigger-field">
											<select value={row.field} aria-label={t("Field of condition {n}", { n: index + 1 })} onChange={(e) => setMatch(match.map((each, i) => (i === index ? { ...each, field: e.target.value } : each)))}>
												<option value="">{t("Choose a field")}</option>
												{chosenFields.map((each) => (
													<option key={each.key} value={each.key}>
														{each.field.title ?? each.key}
													</option>
												))}
											</select>
											<select value={row.op} aria-label={t("Comparison of condition {n}", { n: index + 1 })} onChange={(e) => setMatch(match.map((each, i) => (i === index ? { ...each, op: e.target.value as TriggerCondition["op"] } : each)))}>
												<option value="eq">{t("is")}</option>
												<option value="in">{t("is one of")}</option>
												<option value="gte">{t("is at least")}</option>
												<option value="lte">{t("is at most")}</option>
											</select>
											<input value={row.value} aria-label={t("Value of condition {n}", { n: index + 1 })} placeholder={(chosen?.fields.properties?.[row.field]?.enum ?? []).join(", ")} onChange={(e) => setMatch(match.map((each, i) => (i === index ? { ...each, value: e.target.value } : each)))} />
											<button type="button" className="icon-button" aria-label={t("Remove condition {n}", { n: index + 1 })} onClick={() => setMatch(match.filter((_, i) => i !== index))}>
												<Trash2 size={14} aria-hidden="true" />
											</button>
										</div>
									))}
									{match.length < MAX_CONDITIONS && (
										<button type="button" className="ghost small" onClick={() => setMatch([...match, { field: "", op: "eq", value: "" }])}>
											<Plus size={14} aria-hidden="true" />
											{t(match.length === 0 ? "Add a condition (otherwise every finding of this kind)" : "Add a condition")}
										</button>
									)}
								</div>
							)}
						</>
					)}
					{source === "hook" &&
						(hooks.length === 0 ? (
							<p className="quiet small">{t("Add a webhook under Connections first, then choose it here.")}</p>
						) : (
							<label>
								{t("Webhook")}
								<select value={hook} onChange={(e) => setHook(e.target.value)}>
									{hooks.map((each) => (
										<option key={each.id} value={each.id}>
											{each.name}
										</option>
									))}
								</select>
							</label>
						))}
					{source === "event" && (
						<label>
							{t("Event")}
							{eventKinds.length > 0 ? (
								<select value={event} onChange={(e) => setEvent(e.target.value)}>
									{[...new Set([...eventKinds, ...(event === "" ? [] : [event])])].map((each) => (
										<option key={each} value={each}>
											{eventTitle(each)}
										</option>
									))}
								</select>
							) : (
								<input value={event} placeholder="sales:order.overdue" onChange={(e) => setEvent(e.target.value)} />
							)}
						</label>
					)}
				</fieldset>
				<fieldset>
					<legend>{t("The task it starts")}</legend>
					<label>
						{t("Title")}
						<input value={title} maxLength={300} placeholder={t("Empty uses the rule's name")} onChange={(e) => setTitle(e.target.value)} />
					</label>
					<p className="quiet small">{t("You can put these in the title: {list}", { list: placeholders.join("  ") })}</p>
					{stages.length > 0 && (
						<label>
							{t("Starts at")}
							<select value={stage} onChange={(e) => setStage(e.target.value)}>
								<option value="">{t("The first stage ({stage})", { stage: stages[0]?.name ?? "" })}</option>
								{stages.map((each) => (
									<option key={each.id} value={each.id}>
										{each.name}
									</option>
								))}
								{stage !== "" && !stages.some((each) => each.id === stage) && <option value={stage}>{t("A stage the workflow no longer has")}</option>}
							</select>
						</label>
					)}
					<label>
						{t("Priority")}
						<select value={priority} onChange={(e) => setPriority(e.target.value as Trigger["priority"])}>
							<option value="low">{t("Low")}</option>
							<option value="normal">{t("Normal")}</option>
							<option value="high">{t("High")}</option>
						</select>
					</label>
					<Segmented<Trigger["mode"]>
						label={t("How it starts")}
						value={mode}
						options={[
							{ value: "start", label: t("Start it by itself") },
							{ value: "ask", label: t("Ask an owner first") },
						]}
						onChange={setMode}
					/>
					<label>
						{t("At most this many tasks a day")}
						<input type="number" min={1} max={200} value={perDay} onChange={(e) => setPerDay(e.target.value)} />
					</label>
					<p className="quiet small">{t("Past the limit, findings wait under Findings for an owner. So does the fourth task in a row that agents' findings start with no person acting.")}</p>
				</fieldset>
				{saved !== undefined && (
					<fieldset data-testid="trigger-test">
						<legend>{t("Send a test")}</legend>
						<p className="quiet small">{t("Shows the task a sample would start. Nothing is recorded and no task is made.")}</p>
						{source === "hook" ? (
							<label>
								{t("Sample body (JSON)")}
								<textarea rows={3} value={sample.payload ?? ""} placeholder={'{"issue": {"id": 1, "title": "Checkout fails"}}'} onChange={(e) => setSample({ ...sample, payload: e.target.value })} />
							</label>
						) : (
							<>
								<label>
									{t("Summary")}
									<input value={sample.summary ?? ""} onChange={(e) => setSample({ ...sample, summary: e.target.value })} />
								</label>
								{chosenFields.map((each) => (
									<label key={each.key}>
										{each.field.title ?? each.key}
										<input value={sample[each.key] ?? ""} placeholder={(each.field.enum ?? []).join(", ")} onChange={(e) => setSample({ ...sample, [each.key]: e.target.value })} />
									</label>
								))}
							</>
						)}
						<button type="button" className="ghost small" disabled={test.isPending} onClick={() => test.mutate()}>
							{t("Send a test")}
						</button>
						{tested !== undefined && (
							<p role="status" data-testid="trigger-tested">
								{tested.outcome === "no_match"
									? t("This rule wouldn't take it.")
									: tested.outcome === "would_join"
										? t("It would join a task that's already open.")
										: [
												tested.outcome === "would_hold" ? t("It would wait for an owner ({why}), then start:", { why: heldWhy }) : t("It would start:"),
												`“${tested.task?.title ?? ""}”`,
												tested.task?.stage_name ? t("at {stage}", { stage: tested.task.stage_name }) : "",
												tested.task?.holder ? t("held by {name}", { name: nameOf(tested.task.holder) }) : "",
											]
												.filter((part) => part !== "")
												.join(" ")}
							</p>
						)}
						{test.isError && (
							<p className="inline-error" role="alert">
								{describe(test.error)}
							</p>
						)}
					</fieldset>
				)}
				{save.isError && (
					<p className="inline-error" role="alert">
						{describe(save.error)}
					</p>
				)}
			</div>
			<div className="dialog-actions">
				<button type="button" className="ghost" onClick={onClose}>
					{t(saved === undefined ? "Cancel" : "Close")}
				</button>
				<button type="button" className="primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
					{t(saved === undefined ? "Add the rule" : "Save")}
				</button>
			</div>
		</Dialog>
	);
}

/** A sample body as JSON, or an empty object while it doesn't parse. */
function parseSample(text: string | undefined): unknown {
	try {
		const value: unknown = JSON.parse(text ?? "");
		return typeof value === "object" && value !== null ? value : {};
	} catch {
		return {};
	}
}
