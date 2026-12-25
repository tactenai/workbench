import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Setting, Skeleton, useFeedback } from "../../lib/ui.tsx";
import { type Counts, getCounts, getTenantSettings, getTenantView, type Limits, putTenantSettings, type Scope, type TenantSettings } from "./api.ts";
import { ScopeMemory } from "./ScopeMemory.tsx";

/** Whether this person may open 组织记忆 although they aren't a tenant admin: memory says they curate it. */
export const curates = async () => (await getTenantView()).curator;

/**
 * Administration → 组织记忆: the org's memory for its curators, and 记忆设置 with counts for tenant admins. No
 * screen here reads anyone's personal records: admins get numbers only.
 */
export function OrgMemory() {
	const { t, describe } = useI18n();
	const view = useQuery({ queryKey: ["memory", "tenant-view"], queryFn: getTenantView, retry: false });
	if (view.isPending) return <Skeleton rows={4} />;
	if (view.isError) return <p className="inline-error" role="alert">{describe(view.error)}</p>;
	return (
		<div className="memory-admin" data-testid="org-memory">
			{view.data.curator ? (
				<section className="card">
					<h2>{t("Org memory")}</h2>
					<p className="quiet">{t("What every assistant in this organization knows about it. Members' suggestions wait here for a curator.")}</p>
					<ScopeMemory listing={{ scope: "org" }} add={{ scope: "org" }} reviewer />
				</section>
			) : (
				<p className="quiet">{t("Only memory curators edit the org's memory. Give someone the Memory curator role to look after it.")}</p>
			)}
			{view.data.admin && <TenantMemorySettings />}
		</div>
	);
}

const SCOPES: { scope: Scope; label: string }[] = [
	{ scope: "person", label: "Personal memory" },
	{ scope: "team", label: "Team memory" },
	{ scope: "org", label: "Org memory" },
];

const total = (counts: Counts, scope: Scope) => Object.values(counts[scope] ?? {}).reduce((sum, n) => sum + (n ?? 0), 0);

/** 记忆设置: each scope on or off, limits, the context budget and auto-apply, and how many records each scope holds. */
function TenantMemorySettings() {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const client = useQueryClient();
	const settings = useQuery({ queryKey: ["memory", "tenant-settings"], queryFn: getTenantSettings, retry: false });
	const counts = useQuery({ queryKey: ["memory", "counts"], queryFn: getCounts, retry: false });
	const [draft, setDraft] = useState<TenantSettings>();
	useEffect(() => {
		if (settings.data !== undefined) setDraft(settings.data);
	}, [settings.data]);
	const save = useMutation({
		mutationFn: putTenantSettings,
		onSuccess: (saved) => {
			client.setQueryData(["memory", "tenant-settings"], saved);
			void client.invalidateQueries({ queryKey: ["memory", "tenant-view"] });
			toast(t("Saved"));
		},
		onError: (error: Error) => toast(describe(error)),
	});
	const onOff = (key: "person_on" | "team_on" | "org_on" | "auto_apply_personal", label: string, hint: string) => (
		<Setting title={label} hint={hint}>
			<label className="switch">
				<span className="sr-only">{label}</span>
				<input type="checkbox" role="switch" data-testid={`memory-${key}`} checked={draft?.[key] ?? false} disabled={draft === undefined} onChange={(event) => draft && setDraft({ ...draft, [key]: event.target.checked })} />
				<span aria-hidden="true" />
			</label>
		</Setting>
	);
	const limit = (key: keyof Limits, label: string) => (
		<label className="memory-number">
			{label}
			<input type="number" min={0} value={draft?.limits[key] ?? 0} onChange={(event) => draft && setDraft({ ...draft, limits: { ...draft.limits, [key]: Number(event.target.value) } })} />
		</label>
	);
	return (
		<section className="card" data-testid="memory-settings" aria-labelledby="memory-settings-title">
			<h2 id="memory-settings-title">{t("Memory settings")}</h2>
			{settings.isError && <p className="inline-error" role="alert">{describe(settings.error)}</p>}
			{draft !== undefined && (
				<>
					{onOff("person_on", t("Personal memory"), t("Each person's own memory. Turning it off stops reading and writing it, and deletes nothing."))}
					{onOff("team_on", t("Team memory"), t("Each work group's memory, for its members."))}
					{onOff("org_on", t("Org memory"), t("The organization's memory, kept by its curators."))}
					{onOff("auto_apply_personal", t("Save personal memory without asking"), t("Your assistant adds what people say about themselves to their own memory as they chat, with no draft to confirm. They can undo it. When it's off, they confirm each one."))}
					<Setting title={t("Memory per conversation")} hint={t("How much pinned memory reaches each conversation, in bytes.")}>
						<input type="number" aria-label={t("Memory per conversation")} min={1024} max={32768} step={512} value={draft.budget_bytes} onChange={(event) => setDraft({ ...draft, budget_bytes: Number(event.target.value) })} />
					</Setting>
					<h3>{t("Limits")}</h3>
					<div className="memory-limits">
						{limit("person_active", t("Records per person"))}
						{limit("person_pinned", t("Pinned per person"))}
						{limit("team_active", t("Records per team"))}
						{limit("team_pinned", t("Pinned per team"))}
						{limit("org_active", t("Records in the org"))}
						{limit("org_pinned", t("Pinned in the org"))}
					</div>
					<div className="row-actions">
						<button type="button" className="primary" disabled={save.isPending || JSON.stringify(draft) === JSON.stringify(settings.data)} onClick={() => save.mutate(draft)}>
							{t("Save")}
						</button>
					</div>
				</>
			)}
			<h3>{t("Records")}</h3>
			{counts.isError && <p className="inline-error" role="alert">{describe(counts.error)}</p>}
			{counts.data !== undefined && (
				<table className="memory-counts" data-testid="memory-counts">
					<thead>
						<tr>
							<th scope="col">{t("Memory")}</th>
							<th scope="col">{t("Active")}</th>
							<th scope="col">{t("Suggestions")}</th>
							<th scope="col">{t("All")}</th>
						</tr>
					</thead>
					<tbody>
						{SCOPES.map(({ scope, label }) => (
							<tr key={scope}>
								<th scope="row">{t(label)}</th>
								<td>{counts.data[scope]?.active ?? 0}</td>
								<td>{counts.data[scope]?.suggested ?? 0}</td>
								<td>{total(counts.data, scope)}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</section>
	);
}
