import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircleQuestion } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { answerQuestion, type Handoff, type Item, listHandoffs, listQuestions, type Question, withdrawQuestion } from "./api.ts";
import { shownValue } from "./outputs.ts";
import { Said } from "./Said.tsx";
import { usePeople } from "./usePeople.ts";

/**
 * Who is waited on: a task's open questions, each with who asked whom and since when. The one asked answers here, and the asker
 * may withdraw. A question nobody answers goes to the workflow's lead or the asker's manager (t10-collab's docs/questions.md).
 */
export function TaskQuestions({ item }: { item: Item }) {
	const { t, dateTime } = useI18n();
	const { me } = useWorkspace();
	const { name } = usePeople();
	const open = item.questions ?? [];
	if (open.length === 0) return null;
	return (
		<section className="task-questions" aria-label={t("Questions")}>
			<ul className="plain-list">
				{open.map((question) => (
					<li key={question.id} className="card">
						<p className="quiet">
							<MessageCircleQuestion size={14} aria-hidden="true" />{" "}
							{t("{asker} is waiting on {to} since {when}", { asker: name(question.asker), to: question.to === me.user_id ? t("you") : name(question.to), when: dateTime(question.asked_at) })}
							{question.first_to !== question.to && ` · ${t("first asked {name}", { name: name(question.first_to) })}`}
						</p>
						<Said text={question.question} by={question.asker} />
						{question.to === me.user_id && <AnswerBox item={item} question={question} />}
						{question.asker === me.user_id && <Withdraw item={item} question={question} />}
					</li>
				))}
			</ul>
		</section>
	);
}

function useRefresh(item: Item) {
	const client = useQueryClient();
	return () => {
		void client.invalidateQueries({ queryKey: ["item", item.id] });
		void client.invalidateQueries({ queryKey: ["items"] });
		void client.invalidateQueries({ queryKey: ["events", item.id] });
		void client.invalidateQueries({ queryKey: ["questions", item.id] });
	};
}

function AnswerBox({ item, question }: { item: Item; question: Question }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const refresh = useRefresh(item);
	const [answer, setAnswer] = useState("");
	const send = useMutation({
		mutationFn: () => answerQuestion(question.id, answer.trim()),
		onSuccess: () => {
			setAnswer("");
			refresh();
			toast(t("Answered"));
		},
		onError: (error: Error) => toast(describe(error)),
	});
	return (
		<form
			className="fix-note"
			onSubmit={(event) => {
				event.preventDefault();
				if (answer.trim() !== "") send.mutate();
			}}
		>
			<label>
				{t("Your answer")}
				<textarea rows={3} value={answer} maxLength={4000} onChange={(event) => setAnswer(event.target.value)} />
			</label>
			<div className="row-actions">
				<button type="submit" className="primary small" disabled={answer.trim() === "" || send.isPending}>
					{t("Answer")}
				</button>
			</div>
		</form>
	);
}

function Withdraw({ item, question }: { item: Item; question: Question }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const refresh = useRefresh(item);
	const withdraw = useMutation({ mutationFn: () => withdrawQuestion(question.id), onSuccess: refresh, onError: (error: Error) => toast(describe(error)) });
	return (
		<button type="button" className="link small" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>
			{t("Withdraw the question")}
		</button>
	);
}

/** A task's hand-offs, by ID, for its history. */
export function useHandoffs(item: Item) {
	const handoffs = useQuery({ queryKey: ["handoffs", item.id, item.version], queryFn: () => listHandoffs(item.id), enabled: item.work_group_id !== undefined, staleTime: 30_000 });
	return new Map((handoffs.data ?? []).map((handoff) => [handoff.id, handoff]));
}

/** Every question on a task, with its answer or how it ended, for its Activity. */
export function useQuestions(item: Item) {
	const questions = useQuery({ queryKey: ["questions", item.id, item.version], queryFn: () => listQuestions(item.id), refetchInterval: 15_000, staleTime: 10_000 });
	return questions.data ?? item.questions ?? [];
}

/**
 * What a workflow move handed on: its note, and each output under its field's title. `children`, such as the report its maker
 * commented just before, goes in the same box.
 */
/** A code host move's note, which collab writes from the event: its https links open the pull request or the check. */
export function LinkedNote({ text }: { text: string }) {
	const parts = text.split(/(https:\/\/[^\s]+)/g);
	return (
		<div className="plain" data-testid="code-host-note">
			{parts.map((part, at) =>
				part.startsWith("https://") ? (
					<a key={at} href={part} target="_blank" rel="noreferrer noopener">
						{part}
					</a>
				) : (
					part
				),
			)}
		</div>
	);
}

export function HandoffResult({ handoff, item, children }: { handoff: Handoff | undefined; item: Item; children?: ReactNode }) {
	const stage = handoff === undefined ? undefined : item.workflow?.workflow.stages.find((each) => each.id === handoff.from_stage);
	const keys = handoff === undefined ? [] : Object.keys(handoff.output);
	const extra = children !== undefined && children !== null && children !== false;
	if ((handoff === undefined || (handoff.note === "" && keys.length === 0)) && !extra) return null;
	if (handoff === undefined) return <div className="move-result handoff-result">{children}</div>;
	const order = [...(stage?.outputs?.order ?? []).filter((key) => keys.includes(key)), ...keys.filter((key) => !(stage?.outputs?.order ?? []).includes(key))];
	return (
		<div className="move-result handoff-result">
			{handoff.note !== "" && (handoff.source === "code_host" ? <LinkedNote text={handoff.note} /> : <Said text={handoff.note} by={handoff.by} />)}
			{order.length > 0 && (
				<dl className="handoff-output">
					{order.map((key) => {
						const value = shownValue(handoff.output[key]);
						return (
							<div key={key}>
								<dt>{stage?.outputs?.properties[key]?.title ?? key}</dt>
								<dd>
									{value.url !== undefined ? (
										<a href={value.url} target="_blank" rel="noreferrer noopener">
											{value.text}
										</a>
									) : (
										value.text
									)}
								</dd>
							</div>
						);
					})}
				</dl>
			)}
			{children}
		</div>
	);
}
