import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Server } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { ENVIRONMENT_STATES, type Environment, itemEnvironments, live, releaseEnvironment } from "./environments.ts";

/**
 * A task's environments (运行环境): the machine each stage that names a class runs on, its state, where and since
 * when, and when it goes. Its holders, its work group's owners and collab admins may release one; collab says no to
 * anyone else. Nothing shows for a task that has none, or where t10-sandbox isn't deployed.
 */
export function TaskEnvironments({ item, mayRelease }: { item: string; mayRelease: boolean }) {
	const { t, dateTime } = useI18n();
	const client = useQueryClient();
	const [asking, setAsking] = useState("");
	const envs = useQuery({ queryKey: ["item-environments", item], queryFn: () => itemEnvironments(item), retry: false, refetchInterval: 15_000 });
	const release = useMutation({
		mutationFn: (lease: string) => releaseEnvironment(item, lease),
		onSuccess: () => {
			setAsking("");
			void client.invalidateQueries({ queryKey: ["item-environments", item] });
		},
	});
	const shown = (envs.data ?? []).filter((each) => live(each.state) || each.state === "unplaced" || each.state === "lost");
	if (shown.length === 0) return null;
	return (
		<div className="side-group" data-testid="task-environments">
			<h2>{t("Environment")}</h2>
			<ul className="plain-list">
				{shown.map((env) => (
					<li key={env.lease} data-testid="environment-row">
						<div>
							<Server size={13} aria-hidden="true" /> <strong>{env.class}</strong> <span className={env.state === "ready" ? "pill" : "pill warn"}>{t(ENVIRONMENT_STATES[env.state])}</span>
						</div>
						<div className="quiet">{facts(env, t, dateTime).join(" · ")}</div>
						{mayRelease && live(env.state) && (
							<div className="row-actions">
								{asking === env.lease ? (
									<>
										<span className="quiet">{t("Release it? Work in progress there stops, and its files are deleted.")}</span>
										<button type="button" className="ghost small" onClick={() => setAsking("")}>
											{t("Cancel")}
										</button>
										<button type="button" className="ghost small danger" disabled={release.isPending} onClick={() => release.mutate(env.lease)}>
											{t("Release")}
										</button>
									</>
								) : (
									<button type="button" className="ghost small" onClick={() => setAsking(env.lease)}>
										{t("Release")}
									</button>
								)}
							</div>
						)}
					</li>
				))}
			</ul>
			{release.isError && <p className="error">{t("It couldn't be released. Try again.")}</p>}
		</div>
	);
}

function facts(env: Environment, t: (text: string, values?: Record<string, string | number>) => string, dateTime: (iso: string) => string): string[] {
	const parts: string[] = [];
	if (env.state === "queued" && env.position !== undefined) parts.push(t("Place {n} in the queue", { n: env.position }));
	if (env.host !== undefined && env.host !== "") parts.push(t("On {host}", { host: env.host }));
	parts.push(t("Since {when}", { when: dateTime(env.created) }));
	if (env.ends_at !== undefined && live(env.state)) parts.push(t("Deleted by {when} at the latest", { when: dateTime(env.ends_at) }));
	return parts;
}
