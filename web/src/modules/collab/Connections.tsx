import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cable, Plus, Trash2, Webhook } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { CopyButton, Segmented, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { addSignalHook, listSignalHooks, removeSignalHook, type SignalHook, type WorkGroup } from "./api.ts";
import { CodeHostCard } from "./CodeHost.tsx";
import { recentText, webhookURL } from "./signals.ts";

/** Collab's limit on a work group's webhooks. */
const MAX_WEBHOOKS = 10;

/**
 * What's connected to the work group from outside, for its owners, in one place: the GitHub hooks that move its tasks, and
 * the webhooks whose deliveries become signals for its "Start a task when…" rules.
 */
export function ConnectionsCard({ list, isOwner }: { list: WorkGroup; isOwner: boolean }) {
	const { t } = useI18n();
	if (!isOwner) return null;
	return (
		<section className="connections" aria-label={t("Connections")}>
			<h2>
				<Cable size={16} aria-hidden="true" />
				{t("Connections")}
			</h2>
			<p className="quiet">{t("What reaches this work group from outside t10. Each connection has its own address and secret.")}</p>
			<CodeHostCard list={list} isOwner={isOwner} nested />
			<WebhooksCard list={list} />
		</section>
	);
}

/**
 * The work group's webhooks: any system that can post JSON. Adding one shows its address and its secret, once, with the
 * two ways a sender can prove itself; each lists what its recent deliveries did.
 */
function WebhooksCard({ list }: { list: WorkGroup }) {
	const { t, describe, dateTime } = useI18n();
	const { path } = useWorkspace();
	const { confirm } = useFeedback();
	const client = useQueryClient();
	const [name, setName] = useState("");
	const [shape, setShape] = useState<SignalHook["shape"]>("any");
	const [keyPath, setKeyPath] = useState("");
	const [added, setAdded] = useState<SignalHook | undefined>(undefined);
	const hooks = useQuery({ queryKey: ["signal-hooks", list.id], queryFn: () => listSignalHooks(list.id), retry: false });
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["signal-hooks", list.id] });
		void client.invalidateQueries({ queryKey: ["triggers", list.id] });
	};
	const add = useMutation({
		mutationFn: () => addSignalHook(list.id, { name: name.trim(), shape, ...(shape === "any" && keyPath.trim() !== "" ? { key_path: keyPath.trim() } : {}) }),
		onSuccess: (hook) => {
			setAdded(hook);
			setName("");
			setKeyPath("");
			refresh();
		},
	});
	const remove = useMutation({ mutationFn: (hook: string) => removeSignalHook(list.id, hook), onSuccess: refresh });
	const off = hooks.error instanceof ApiError && hooks.error.code === "signal_hooks_off";
	const askRemove = async (hook: SignalHook) => {
		if (await confirm({ title: t("Remove {name}?", { name: hook.name }), body: t("Deliveries to it will be refused, and the rules that listen to it stop starting tasks. Remove it at the sender too."), action: t("Remove"), danger: true })) {
			if (added?.id === hook.id) setAdded(undefined);
			remove.mutate(hook.id);
		}
	};
	const failure = add.error ?? remove.error ?? (off ? null : hooks.error);
	return (
		<section className="code-host" aria-label={t("Webhooks")}>
			<h3>
				<Webhook size={15} aria-hidden="true" />
				{t("Webhooks")}
			</h3>
			<p className="quiet">{t("Any system that can post JSON, such as an error tracker or a monitor. A delivery starts a task when a rule under “Start a task when…” listens to the webhook; otherwise it waits under Findings.")}</p>
			{off ? (
				<p className="quiet">{t("Webhooks aren't set up on this deployment.")}</p>
			) : (
				<>
					{added?.secret !== undefined && (
						<div className="code-host-added" role="status" data-testid="signal-hook-added">
							<p>
								<strong>{t("Give the sender these")}</strong>
							</p>
							<label>
								{t("Address (POST)")}
								<span className="code-host-copy">
									<code data-testid="signal-hook-url">{webhookURL(added)}</code>
									<CopyButton text={webhookURL(added)} label="Copy" className="ghost small" />
								</span>
							</label>
							<label>
								{t("Secret")}
								<span className="code-host-copy">
									<code data-testid="signal-hook-secret">{added.secret}</code>
									<CopyButton text={added.secret} label="Copy" className="ghost small" />
								</span>
							</label>
							<p className="quiet small">{t("The secret won't be shown again: copy it now.")}</p>
							<p className="quiet small">
								{t("A sender proves itself one of two ways: it signs the body with the secret (the header X-Hub-Signature-256, as GitHub does), or it sends the header Authorization: Bearer followed by the secret.")}
							</p>
							{added.shape === "t10" && <p className="quiet small">{t("The body is JSON with kind, summary and fields, where kind is one of this work group's kinds of finding.")}</p>}
							<button type="button" className="ghost small" onClick={() => setAdded(undefined)}>
								{t("Done")}
							</button>
						</div>
					)}
					{(hooks.data ?? []).map((hook) => (
						<div key={hook.id} className="code-host-hook" data-testid="signal-hook">
							<div className="code-host-hook-head">
								<strong>{hook.name}</strong>
								<span className="quiet small">{t(hook.shape === "t10" ? "Webhook · sends findings in t10's shape" : "Webhook · any JSON")}</span>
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
										<li key={delivery.signal_id}>
											<span className="quiet small">{dateTime(delivery.at)}</span>
											<span>{recentText(delivery, t)}</span>
											{delivery.item_id !== undefined && delivery.item_id !== "" && <Link to={path(`tasks/${delivery.item_id}`)}>{t("Open the task")}</Link>}
										</li>
									))}
								</ul>
							)}
						</div>
					))}
					{(hooks.data?.length ?? 0) < MAX_WEBHOOKS && (
						<form
							className="webhook-add"
							onSubmit={(event) => {
								event.preventDefault();
								if (name.trim() !== "") add.mutate();
							}}
						>
							<div className="code-host-add">
								<input value={name} maxLength={100} placeholder={t("Name, such as the system that sends")} aria-label={t("Name of the webhook")} onChange={(event) => setName(event.target.value)} />
								<button type="submit" className="ghost small" disabled={name.trim() === "" || add.isPending}>
									<Plus size={14} aria-hidden="true" />
									{t("Add a webhook")}
								</button>
							</div>
							{name.trim() !== "" && (
								<>
									<Segmented<SignalHook["shape"]>
										label={t("What it sends")}
										value={shape}
										options={[
											{ value: "any", label: t("Any JSON") },
											{ value: "t10", label: t("Findings in t10's shape") },
										]}
										onChange={setShape}
									/>
									{shape === "any" && (
										<label className="quiet small">
											{t("Where the body says what it's about, such as issue.id (optional). Deliveries with the same value join one task.")}
											<input value={keyPath} maxLength={200} placeholder="issue.id" aria-label={t("Where the body says what it's about")} onChange={(event) => setKeyPath(event.target.value)} />
										</label>
									)}
								</>
							)}
						</form>
					)}
					{failure !== null && (
						<p className="inline-error" role="alert">
							{describe(failure as Error)}
						</p>
					)}
				</>
			)}
		</section>
	);
}
