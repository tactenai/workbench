import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitPullRequest, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { CopyButton, useFeedback } from "../../lib/ui.tsx";
import { addCodeHook, type CodeDelivery, type CodeHook, listCodeHooks, removeCodeHook, type WorkGroup } from "./api.ts";

/** The GitHub events a hook sends, as GitHub's webhook settings name them. */
export const GITHUB_EVENTS = ["Pull requests", "Check suites", "Check runs"];

/** A hook's payload URL: Workbench's public address, where GitHub reaches it, followed by the hook's path. */
export const payloadURL = (hook: Pick<CodeHook, "path">, origin = window.location.origin) => origin.replace(/\/+$/, "") + hook.path;

type Translate = ReturnType<typeof useI18n>["t"];

/** What a delivery did, in words. */
export function outcomeText(outcome: CodeDelivery["outcome"], items: number, t: Translate): string {
	switch (outcome) {
		case "moved":
			return items === 1 ? t("Moved 1 task") : t("Moved {n} tasks", { n: items });
		case "no_item":
			return t("No task links this pull request");
		case "no_stage":
			return t("No task was at a stage that moves on this");
		case "stale_commit":
			return t("A check on an older commit: nothing moved");
		default:
			return t("Nothing to do");
	}
}

/**
 * The work group's code host, for its owners: the GitHub hooks that move its tasks on pull request events, each with its
 * recent deliveries. It sits under the work group's Connections, beside its webhooks. Adding one shows its payload URL and its secret, once, with the events to tick on GitHub.
 */
export function CodeHostCard({ list, isOwner, nested = false }: { list: WorkGroup; isOwner: boolean; nested?: boolean }) {
	const { t, describe, dateTime } = useI18n();
	const { confirm } = useFeedback();
	const client = useQueryClient();
	const [name, setName] = useState("");
	const [added, setAdded] = useState<CodeHook | undefined>(undefined);
	const hooks = useQuery({ queryKey: ["code-hooks", list.id], queryFn: () => listCodeHooks(list.id), enabled: isOwner, retry: false });
	const refresh = () => void client.invalidateQueries({ queryKey: ["code-hooks", list.id] });
	const add = useMutation({
		mutationFn: () => addCodeHook(list.id, name.trim()),
		onSuccess: (hook) => {
			setAdded(hook);
			setName("");
			refresh();
		},
	});
	const remove = useMutation({ mutationFn: (hook: string) => removeCodeHook(list.id, hook), onSuccess: refresh });
	if (!isOwner) return null;
	// Under Connections it's one of the connections, a level down.
	const Heading = nested ? "h3" : "h2";
	const off = hooks.error instanceof ApiError && hooks.error.code === "code_hooks_off";
	const askRemove = async (hook: CodeHook) => {
		if (await confirm({ title: t("Remove {name}?", { name: hook.name }), body: t("GitHub's deliveries to it will be refused, and tasks stop moving on its events. Remove the webhook on GitHub too."), action: t("Remove"), danger: true })) {
			if (added?.id === hook.id) setAdded(undefined);
			remove.mutate(hook.id);
		}
	};
	return (
		<section className="code-host" aria-label={t("Code host")}>
			<Heading>
				<GitPullRequest size={16} aria-hidden="true" />
				{t("Code host")}
			</Heading>
			<p className="quiet">{t("Connect GitHub, and a merged pull request or a failing check moves this work group's tasks at the stages that listen for it. Choose those stages in the workflow.")}</p>
			{off ? (
				<p className="quiet">{t("Code host hooks aren't set up on this deployment.")}</p>
			) : (
				<>
					{added?.secret !== undefined && (
						<div className="code-host-added" role="status" data-testid="code-hook-added">
							<p>
								<strong>{t("Add a webhook on GitHub with these")}</strong>
							</p>
							<label>
								{t("Payload URL")}
								<span className="code-host-copy">
									<code data-testid="code-hook-url">{payloadURL(added)}</code>
									<CopyButton text={payloadURL(added)} label="Copy" className="ghost small" />
								</span>
							</label>
							<label>
								{t("Secret")}
								<span className="code-host-copy">
									<code data-testid="code-hook-secret">{added.secret}</code>
									<CopyButton text={added.secret} label="Copy" className="ghost small" />
								</span>
							</label>
							<p className="quiet small">{t("Content type application/json. The secret won't be shown again: copy it now.")}</p>
							<p className="quiet small">{t("Send these events: {events}.", { events: GITHUB_EVENTS.map((each) => t(each)).join(t(", ")) })}</p>
							<button type="button" className="ghost small" onClick={() => setAdded(undefined)}>
								{t("Done")}
							</button>
						</div>
					)}
					{(hooks.data ?? []).map((hook) => (
						<div key={hook.id} className="code-host-hook" data-testid="code-hook">
							<div className="code-host-hook-head">
								<strong>{hook.name}</strong>
								<span className="quiet small">GitHub</span>
								<span className="spacer" />
								<button type="button" className="ghost small danger-text" disabled={remove.isPending} onClick={() => void askRemove(hook)}>
									<Trash2 size={14} aria-hidden="true" />
									{t("Remove")}
								</button>
							</div>
							{hook.deliveries.length === 0 ? (
								<p className="quiet small">{t("No deliveries yet.")}</p>
							) : (
								<ul className="code-host-deliveries" aria-label={t("Recent deliveries to {name}", { name: hook.name })}>
									{hook.deliveries.map((delivery) => (
										<li key={delivery.id}>
											<span className="quiet small">{dateTime(delivery.at)}</span>
											<code>{delivery.event}</code>
											<span>{outcomeText(delivery.outcome, delivery.items.length, t)}</span>
										</li>
									))}
								</ul>
							)}
						</div>
					))}
					{(hooks.data?.length ?? 0) < 5 && (
						<form
							className="code-host-add"
							onSubmit={(event) => {
								event.preventDefault();
								if (name.trim() !== "") add.mutate();
							}}
						>
							<input value={name} maxLength={100} placeholder={t("Name, such as the repository")} aria-label={t("Name of the GitHub hook")} onChange={(event) => setName(event.target.value)} />
							<button type="submit" className="ghost small" disabled={name.trim() === "" || add.isPending}>
								<Plus size={14} aria-hidden="true" />
								{t("Connect GitHub")}
							</button>
						</form>
					)}
					{(add.error ?? remove.error ?? hooks.error) !== null && (
						<p className="inline-error" role="alert">
							{describe((add.error ?? remove.error ?? hooks.error) as Error)}
						</p>
					)}
				</>
			)}
		</section>
	);
}
