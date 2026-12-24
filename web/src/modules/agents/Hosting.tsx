import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Server, Trash2 } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Setting } from "../../lib/ui.tsx";
import { environmentClasses } from "../collab/environments.ts";
import type { Hosting } from "./api.ts";
import { type ConnectedRunner, listTeammateSecrets, MAX_SECRETS, publishTeammateConfig, removeTeammateSecret, SECRET_NAME, setTeammateSecret, type TeammateView } from "./teammates.ts";

/** The hosting a teammate has: absent is someone's runner, as before hosting existed. */
export const hostingOf = (view: TeammateView): Hosting => view.config.content.hosting ?? { mode: "runner" };

/**
 * Where an external teammate's work runs: on a machine someone runs t10-runner on (在我的机器上), or in each task's
 * environment, started by t10 (由 t10 托管), with the class to use when the stage names none, the repository it clones,
 * and the secrets its agent gets there. The choice is published as part of the teammate's configuration, so it applies
 * to its next run; a run already started finishes where it is.
 */
export function HostingCard({ id, view, onSaved }: { id: string; view: TeammateView; onSaved(): void }) {
	const { t } = useI18n();
	const current = hostingOf(view);
	const [mode, setMode] = useState(current.mode);
	const [klass, setKlass] = useState(current.class ?? "");
	const [repository, setRepository] = useState(current.repository ?? "");
	const classes = useQuery({ queryKey: ["environment-classes"], queryFn: environmentClasses, retry: false, staleTime: 60_000 });
	const save = useMutation({
		mutationFn: () => {
			const hosting: Hosting = mode === "runner" ? { mode } : { mode, ...(klass === "" ? {} : { class: klass }), repository: repository.trim() };
			return publishTeammateConfig(id, { content: { ...view.config.content, hosting }, version: view.config.version, reason: mode === "t10" ? "Hosted by t10" : "Runs on our machines" });
		},
		onSuccess: onSaved,
	});
	const offered = classes.data ?? [];
	const changed = mode !== current.mode || (mode === "t10" && (klass !== (current.class ?? "") || repository.trim() !== (current.repository ?? "")));
	const missingRepository = mode === "t10" && repository.trim() === "";
	return (
		<div className="card" data-testid="teammate-hosting">
			<h2>{t("Where it runs")}</h2>
			<div className="row" role="radiogroup" aria-label={t("Where it runs")}>
				<label className="with-label">
					<input type="radio" name="hosting" checked={mode === "runner"} onChange={() => setMode("runner")} />
					<span>{t("On our machines")}</span>
				</label>
				<label className="with-label">
					<input type="radio" name="hosting" checked={mode === "t10"} disabled={offered.length === 0 && current.mode !== "t10"} onChange={() => setMode("t10")} />
					<span>{t("Hosted by t10")}</span>
				</label>
			</div>
			<p className="quiet">
				{mode === "runner"
					? t("Your team runs t10-runner on a machine next to the code, with the runner key below.")
					: t("t10 starts the runner in each task's environment, works on the repository there in the task's own branch, and deletes the environment when the task is done. No runner key is needed.")}
			</p>
			{offered.length === 0 && current.mode !== "t10" && <p className="quiet">{t("This deployment has no environments, so t10 can't host it.")}</p>}
			{mode === "t10" && (
				<>
					<Setting title={t("Environment")} hint={t("Used when the task's stage names none.")}>
						<select value={klass} aria-label={t("Environment")} onChange={(event) => setKlass(event.target.value)}>
							<option value="">{t("Only what the stage names")}</option>
							{offered.map((each) => (
								<option key={each.name} value={each.name}>
									{each.name}
								</option>
							))}
							{klass !== "" && !offered.some((each) => each.name === klass) && <option value={klass}>{klass}</option>}
						</select>
					</Setting>
					<Setting title={t("Repository")} hint={t("Cloned into the environment on a task's first run there.")}>
						<input value={repository} maxLength={500} placeholder="https://github.com/your-org/your-app.git" aria-label={t("Repository")} onChange={(event) => setRepository(event.target.value)} />
					</Setting>
				</>
			)}
			{changed && (
				<div className="row-actions">
					<button type="button" className="primary small" disabled={save.isPending || missingRepository} onClick={() => save.mutate()}>
						{t("Save")}
					</button>
					{missingRepository && <span className="quiet">{t("Name the repository it works on.")}</span>}
				</div>
			)}
			{save.isError && <p className="error">{t("It wasn't saved. Reload and try again.")}</p>}
			{current.mode === "t10" && <Secrets id={id} />}
		</div>
	);
}

/** A hosted teammate's secrets, by name: set or replace one, or remove it. A value is never shown again. */
function Secrets({ id }: { id: string }) {
	const { t, dateTime } = useI18n();
	const client = useQueryClient();
	const [name, setName] = useState("");
	const [value, setValue] = useState("");
	const secrets = useQuery({ queryKey: ["teammate-secrets", id], queryFn: () => listTeammateSecrets(id) });
	const refresh = () => void client.invalidateQueries({ queryKey: ["teammate-secrets", id] });
	const set = useMutation({
		mutationFn: () => setTeammateSecret(id, name, value),
		onSuccess: () => {
			setName("");
			setValue("");
			refresh();
		},
	});
	const remove = useMutation({ mutationFn: (secret: string) => removeTeammateSecret(id, secret), onSuccess: refresh });
	const list = secrets.data ?? [];
	const badName = name !== "" && !SECRET_NAME.test(name);
	const full = list.length >= MAX_SECRETS && !list.some((each) => each.name === name);
	return (
		<div data-testid="teammate-secrets">
			<h3>
				<KeyRound size={14} aria-hidden="true" /> {t("Secrets")}
			</h3>
			<p className="quiet">{t("Given to its agent as environment variables in its hosted runs only, such as GH_TOKEN. The agent can read them, so give it only what its work needs.")}</p>
			{list.length > 0 && (
				<ul className="plain-list">
					{list.map((each) => (
						<li key={each.name} data-testid="secret-row">
							<code>{each.name}</code> <span className="quiet">{t("Set {when}", { when: dateTime(each.set_at) })}</span>{" "}
							<button type="button" className="icon-button" aria-label={t("Remove {name}", { name: each.name })} disabled={remove.isPending} onClick={() => remove.mutate(each.name)}>
								<Trash2 size={13} aria-hidden="true" />
							</button>
						</li>
					))}
				</ul>
			)}
			<form
				className="row"
				onSubmit={(event) => {
					event.preventDefault();
					if (name !== "" && value !== "" && !badName && !full) set.mutate();
				}}
			>
				<input value={name} maxLength={64} placeholder="GH_TOKEN" aria-label={t("Secret name")} onChange={(event) => setName(event.target.value.toUpperCase())} />
				<input type="password" autoComplete="off" value={value} placeholder={t("Value")} aria-label={t("Secret value")} onChange={(event) => setValue(event.target.value)} />
				<button type="submit" className="ghost small" disabled={set.isPending || name === "" || value === "" || badName || full}>
					{list.some((each) => each.name === name) ? t("Replace") : t("Add")}
				</button>
			</form>
			{badName && <p className="error">{t("A name is capital letters, digits and _, starting with a letter.")}</p>}
			{full && <p className="error">{t("A teammate holds at most {count} secrets.", { count: MAX_SECRETS })}</p>}
			{set.isError && <p className="error">{t("The secret wasn't saved. Try again.")}</p>}
		</div>
	);
}

/** What a connected runner says about its machine: system, chip, Xcode and classes, and whether it may sleep. */
export function RunnerMachine({ runner }: { runner: ConnectedRunner }) {
	const { t } = useI18n();
	const system = runner.os === "darwin" ? "macOS" : runner.os === "linux" ? "Linux" : (runner.os ?? "");
	const parts = [
		[system, runner.os_version ?? ""].filter((part) => part !== "").join(" "),
		runner.arch ?? "",
		runner.xcode !== undefined && runner.xcode !== "" ? t("Xcode {version}", { version: runner.xcode }) : "",
		(runner.classes ?? []).length > 0 ? t("Takes {classes}", { classes: (runner.classes ?? []).join(", ") }) : "",
	].filter((part) => part !== "");
	return (
		<>
			{parts.length > 0 && (
				<div className="quiet" data-testid="runner-machine">
					<Server size={12} aria-hidden="true" /> {parts.join(" · ")}
				</div>
			)}
			{runner.not_ready !== undefined && runner.not_ready !== "" && (
				<div className="error" data-testid="runner-not-ready">
					{t("Not taking work: {reason}", { reason: runner.not_ready })}
				</div>
			)}
			{runner.sleep_risk === true && (
				<div className="error" data-testid="runner-sleep-risk">
					{t("This Mac may go to sleep while it works. Turn off sleep in its Energy settings, or keep it plugged in.")}
				</div>
			)}
		</>
	);
}
