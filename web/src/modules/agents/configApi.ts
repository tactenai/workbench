import {
	type AgentConfigContent,
	type AgentConfigVersion,
	type AgentConfigView,
	discardAgentConfigDraft,
	getAgentConfig,
	getAgentConfigHistory,
	publishAgentConfig,
	saveAgentConfigDraft,
} from "./api.ts";
import { discardTeammateConfigDraft, getTeammate, getTeammateHistory, publishTeammateConfig, saveTeammateConfigDraft, type TeammateView } from "./teammates.ts";

/** Whose configuration an editor shows: the tenant's customization of an agent, or one teammate's own. */
export type ConfigScope = { kind: "agent"; agent: string } | { kind: "teammate"; id: string; agent: string; account: string; name: string };

/** The same calls for either scope, answering the agent's shape, so one editor serves both. */
export type ConfigApi = {
	key: readonly unknown[];
	historyKey: readonly unknown[];
	/** Where the reach view keeps the tools seen at a publish (see reach.ts). */
	known: string;
	get(): Promise<AgentConfigView>;
	saveDraft(draft: { content: AgentConfigContent; base_version: number }): Promise<AgentConfigView>;
	discardDraft(): Promise<unknown>;
	publish(body: { content: AgentConfigContent; version: number; reason: string }): Promise<AgentConfigView>;
	history(): Promise<AgentConfigVersion[]>;
};

/** A teammate's view as the editor reads an agent's: its kept tools are the agent's and every teammate's. */
export function teammateConfigView(view: TeammateView): AgentConfigView {
	return {
		config: view.config,
		draft: view.draft ?? null,
		models: view.models,
		keep_tools: [...new Set([...view.keep_tools, ...(view.teammate_keep_tools ?? [])])],
		...(view.workspace_network_ceiling === undefined ? {} : { workspace_network_ceiling: view.workspace_network_ceiling }),
		...(view.hooks === undefined ? {} : { hooks: view.hooks }),
	};
}

export function configApi(scope: ConfigScope): ConfigApi {
	if (scope.kind === "agent") {
		const { agent } = scope;
		return {
			key: ["agent-config", agent],
			historyKey: ["agent-config-history", agent],
			known: `agent:${agent}`,
			get: () => getAgentConfig(agent),
			saveDraft: (draft) => saveAgentConfigDraft(agent, draft),
			discardDraft: () => discardAgentConfigDraft(agent),
			publish: (body) => publishAgentConfig(agent, body),
			history: () => getAgentConfigHistory(agent),
		};
	}
	const { id } = scope;
	return {
		key: ["teammate-config", id],
		historyKey: ["teammate-history", id],
		known: `teammate:${id}`,
		get: () => getTeammate(id).then(teammateConfigView),
		saveDraft: (draft) => saveTeammateConfigDraft(id, draft).then(teammateConfigView),
		discardDraft: () => discardTeammateConfigDraft(id),
		publish: (body) => publishTeammateConfig(id, body).then(teammateConfigView),
		history: () => getTeammateHistory(id),
	};
}
