import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plug, Plus, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { Link } from "react-router-dom";
import { type Connector, listConnectors } from "../../connectors/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Empty, Skeleton } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { listTools } from "../../skills/api.ts";
import type { AgentConfigContent, Hook, HookPoint } from "./api.ts";
import "./checks.css";
import { CHECK_POINTS, connectorProblem, DEFAULT_WAIT_MS, MAX_CHECKS, move, newCheck, toolProblem } from "./checks.ts";

const LABELS: Record<HookPoint, string> = {
	before_tool_call: "Before the agent uses a tool",
	before_prompt: "Before the agent reads a message",
	on_final_answer: "Before the person gets the answer",
};

/** Why a connector or a tool can't be chosen (checks.ts). */
const REASONS: Record<string, string> = {
	"not published": "not published",
	"each person signs in to it": "each person signs in to it",
	"not assigned to this agent": "not assigned to this agent",
	"doesn't say it only reads": "doesn't say it only reads",
};

/**
 * Checks (检查): the tenant's own server, asked before the agent uses a tool, reads a message or gives an answer. Each is a tool on one of
 * the tenant's connectors, and they run in the order listed. See t10-agent-control's docs/tenant-hooks.md.
 */
export function ChecksTab({ agent, content, allowed, teammate, onChange }: { agent: string; content: AgentConfigContent; allowed: readonly string[]; teammate: boolean; onChange(next: AgentConfigContent): void }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const listed = useQuery({ queryKey: ["connectors"], queryFn: listConnectors, retry: false });
	const tools = useQuery({ queryKey: ["skill-tools", agent], queryFn: () => listTools(agent), retry: false });
	const hooks = content.hooks ?? [];
	const set = (next: Hook[]) => onChange({ ...content, hooks: next });
	if (listed.isPending) return <Skeleton rows={4} />;
	if (listed.isError) return <Empty icon={Plug} title={t("Connectors can't be read right now.")} />;
	const connectors = listed.data.connectors;
	const usable = connectors.some((connector) => connectorProblem(connector, agent) === undefined);
	const owned = (tools.data ?? []).flatMap((tool) => (typeof tool.owner === "string" && tool.owner !== "" ? [`${tool.owner}:${tool.tool}`] : []));
	return (
		<div className="skills-form" data-testid="agent-checks">
			<p className="quiet">
				{t("A check asks your own server before the agent goes on. It can allow, change or stop, and each one adds waiting time. They run in this order, and each sees what the one before it changed.")}
			</p>
			<p className="quiet">
				{t("A check runs only inside this agent. A rule that must hold everywhere belongs in Policy.")} <Link to={`${path("admin")}?tab=agents`}>{t("Open Policy")}</Link>
			</p>
			{hooks.map((hook, index) => (
				<CheckCard
					key={index}
					hook={hook}
					agent={agent}
					teammate={teammate}
					connectors={connectors}
					tools={owned}
					first={index === 0}
					last={index === hooks.length - 1}
					onChange={(next) => set(hooks.map((other, at) => (at === index ? next : other)))}
					onMove={(by) => set(move(hooks, index, by))}
					onRemove={() => set(hooks.filter((_, at) => at !== index))}
				/>
			))}
			{!usable && (
				<p className="skills-notice" role="status" data-testid="checks-no-connector">
					<Plug size={14} aria-hidden="true" />
					<span>
						{t("A check needs a published connector with a shared sign-in or none, assigned to this agent, with a tool that says it only reads.")} <Link to={path("connectors")}>{t("Open Connectors")}</Link>
					</span>
				</p>
			)}
			{usable && hooks.length < MAX_CHECKS && (
				<div className="row-actions">
					{CHECK_POINTS.filter((on) => allowed.includes(on)).map((on) => (
						<button key={on} type="button" className="ghost small" onClick={() => set([...hooks, newCheck(on, hooks)])} data-testid={`checks-add-${on}`}>
							<Plus size={13} aria-hidden="true" /> {t(LABELS[on])}
						</button>
					))}
				</div>
			)}
			{hooks.length >= MAX_CHECKS && <p className="quiet">{t("An agent has at most {max} checks.", { max: MAX_CHECKS })}</p>}
		</div>
	);
}

function CheckCard({
	hook,
	agent,
	teammate,
	connectors,
	tools,
	first,
	last,
	onChange,
	onMove,
	onRemove,
}: {
	hook: Hook;
	agent: string;
	teammate: boolean;
	connectors: Connector[];
	/** The agent's tools, as `owner:tool`, to pick what a tool check covers. */
	tools: string[];
	first: boolean;
	last: boolean;
	onChange(next: Hook): void;
	onMove(by: -1 | 1): void;
	onRemove(): void;
}) {
	const { t } = useI18n();
	const connector = connectors.find((entry) => entry.id === hook.connector);
	const lost = hook.connector !== "" && (connector === undefined || connectorProblem(connector, agent) !== undefined);
	const defs = (connector?.live?.tool_defs ?? []).filter((def) => connector?.live?.tools.includes(def.name));
	const gone = !lost && hook.tool !== "" && !defs.some((def) => def.name === hook.tool && toolProblem(def) === undefined);
	const messages = hook.on === "before_prompt";
	const answers = hook.on === "on_final_answer";
	const covers = hook.on === "before_tool_call";
	const held = hook.hold === true;
	const server = connector?.title ?? t("the server you choose");
	const owners = [...new Set(tools.map((tool) => tool.slice(0, tool.indexOf(":"))))].sort();
	const cover = (pattern: string) => onChange({ ...hook, match: [...(hook.match ?? []).filter((line) => line.trim() !== "" && line !== pattern), pattern] });
	return (
		<fieldset className="card check-card" data-testid={`check-${hook.on}`}>
			<legend className="sr-only">{hook.id}</legend>
			<div className="skill-head">
				<strong>
					<ShieldCheck size={14} aria-hidden="true" /> {t(LABELS[hook.on])}
				</strong>
				<div className="row-actions">
					<button type="button" className="ghost small" disabled={first} onClick={() => onMove(-1)} aria-label={t("Move up")} data-testid="check-up">
						<ArrowUp size={13} aria-hidden="true" />
					</button>
					<button type="button" className="ghost small" disabled={last} onClick={() => onMove(1)} aria-label={t("Move down")} data-testid="check-down">
						<ArrowDown size={13} aria-hidden="true" />
					</button>
					<button type="button" className="ghost small" onClick={onRemove} aria-label={t("Remove check")} data-testid="check-remove">
						<Trash2 size={13} aria-hidden="true" />
					</button>
				</div>
			</div>
			<label>
				<span>{t("Name")}</span>
				<input
					value={hook.id}
					maxLength={40}
					onChange={(event) => onChange({ ...hook, id: event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+/, "") })}
					data-testid="check-name"
				/>
				<span className="quiet">{t("Lower-case letters, digits and dashes. The conversation's record names it.")}</span>
			</label>
			<label>
				<span>{t("Your server")}</span>
				<select value={hook.connector} onChange={(event) => onChange({ ...hook, connector: event.target.value, tool: "" })} data-testid="check-connector">
					<option value="">{t("Choose a connector")}</option>
					{hook.connector !== "" && connector === undefined && <option value={hook.connector}>{t("A deleted connector")}</option>}
					{connectors.map((entry) => {
						const problem = connectorProblem(entry, agent);
						return (
							<option key={entry.id} value={entry.id} disabled={problem !== undefined}>
								{problem === undefined ? entry.title : `${entry.title} (${t(REASONS[problem] ?? problem)})`}
							</option>
						);
					})}
				</select>
			</label>
			<label>
				<span>{t("The tool that decides")}</span>
				<select value={hook.tool} disabled={connector === undefined} onChange={(event) => onChange({ ...hook, tool: event.target.value })} data-testid="check-tool">
					<option value="">{t("Choose a tool")}</option>
					{hook.tool !== "" && !defs.some((def) => def.name === hook.tool) && <option value={hook.tool}>{hook.tool}</option>}
					{defs.map((def) => {
						const problem = toolProblem(def);
						return (
							<option key={def.name} value={def.name} disabled={problem !== undefined}>
								{problem === undefined ? def.name : `${def.name} (${t(REASONS[problem] ?? problem)})`}
							</option>
						);
					})}
				</select>
				<span className="quiet">{t("The agent can't use this tool itself.")}</span>
			</label>
			{(lost || gone) && (
				<p className="skills-notice" role="alert" data-testid="check-broken">
					<TriangleAlert size={14} aria-hidden="true" />
					{t("This check can't reach its tool, so it does what you chose for no answer. Choose another, or remove the check.")}
				</p>
			)}
			{covers && (
				<>
					<label>
						<span>{t("Tools it covers")}</span>
						<textarea rows={3} value={(hook.match ?? []).join("\n")} placeholder="crm:refund_*" onChange={(event) => onChange({ ...hook, match: event.target.value.split("\n") })} data-testid="check-match" />
						<span className="quiet">{t("One per line, as owner:tool. * matches anything, as in crm:*.")}</span>
					</label>
					{tools.length > 0 && (
						<select aria-label={t("Add one of the agent's tools")} value="" onChange={(event) => event.target.value !== "" && cover(event.target.value)} data-testid="check-match-add">
							<option value="">{t("Add one of the agent's tools")}</option>
							{owners.map((owner) => (
								<optgroup key={owner} label={owner}>
									<option value={`${owner}:*`}>{`${owner}:*`}</option>
									{tools.filter((tool) => tool.startsWith(`${owner}:`)).map((tool) => (
										<option key={tool} value={tool}>
											{tool}
										</option>
									))}
								</optgroup>
							))}
						</select>
					)}
					<label>
						<span>{t("Arguments to send")}</span>
						<textarea rows={2} value={(hook.arguments ?? []).join("\n")} onChange={(event) => onChange({ ...hook, arguments: event.target.value.split("\n") })} data-testid="check-arguments" />
						<span className="quiet">{t("One name per line. Leave it empty to send them all.")}</span>
					</label>
				</>
			)}
			<p className="skills-notice" role="note" data-testid="check-leaves">
				<TriangleAlert size={14} aria-hidden="true" />
				{answers
					? t("Every answer this agent gives goes to {server}, with who it's for.", { server })
					: messages
					? t("Every message people send this agent goes to {server}, with who sent it.", { server })
					: t("Each covered call goes to {server}: the tool's name, the arguments above, and who the agent works for.", { server })}
			</p>
			{answers && (
				<div className="check-choice" role="radiogroup" aria-label={t("While it's checked")}>
					<strong>{t("While it's checked")}</strong>
					<label className="check-option">
						<input
							type="radio"
							checked={!held}
							onChange={() => {
								const { hold: _, inCalls: __, ...rest } = hook;
								onChange(rest);
							}}
							data-testid="check-show"
						/>
						<span>{t("Show the answer as it's written")}</span>
					</label>
					<label className="check-option">
						{/* A teammate takes no calls, so there's nothing to choose. */}
						<input type="radio" checked={held} onChange={() => onChange({ ...hook, hold: true, ...(teammate ? { inCalls: false } : {}) })} data-testid="check-hold" />
						<span>{t("Hold the answer until the check passes")}</span>
					</label>
					<span className="quiet" data-testid="check-hold-cost">
						{held ? t("People wait for the whole answer, and see only that the agent is working.") : t("People may read what the check then corrects or takes back.")}
					</span>
				</div>
			)}
			{answers && held && !teammate && (
				<div className="check-choice" role="radiogroup" aria-label={t("In voice calls")}>
					<strong>{t("In voice calls")}</strong>
					<label className="check-option">
						<input type="radio" checked={hook.inCalls === true} onChange={() => onChange({ ...hook, inCalls: true })} data-testid="check-calls-on" />
						<span>{t("Check there too: every answer is spoken after it")}</span>
					</label>
					<label className="check-option">
						<input type="radio" checked={hook.inCalls === false} onChange={() => onChange({ ...hook, inCalls: false })} data-testid="check-calls-off" />
						<span>{t("Don't check: people can hear unchecked answers by phone")}</span>
					</label>
					{hook.inCalls === undefined && <span className="quiet">{t("Choose one before publishing.")}</span>}
				</div>
			)}
			<div className="check-choice" role="radiogroup" aria-label={t("If it doesn't answer")}>
				<strong>{t("If it doesn't answer")}</strong>
				<label className="check-option">
					<input type="radio" checked={hook.onFailure === "block" || (covers && hook.onFailure === undefined)} onChange={() => onChange({ ...hook, onFailure: "block" })} data-testid="check-stop" />
					<span>{t("Stop")}</span>
				</label>
				<label className="check-option">
					<input type="radio" checked={hook.onFailure === "allow"} onChange={() => onChange({ ...hook, onFailure: "allow" })} data-testid="check-go-on" />
					<span>{t("Go on without the check")}</span>
				</label>
				{!covers && hook.onFailure === undefined && <span className="quiet">{t("Choose one before publishing.")}</span>}
			</div>
			<label>
				<span>{t("Wait at most (milliseconds)")}</span>
				<input
					type="number"
					min={100}
					max={5000}
					step={100}
					value={hook.timeoutMs ?? DEFAULT_WAIT_MS}
					onChange={(event) => onChange({ ...hook, timeoutMs: Math.round(Number(event.target.value)) || 0 })}
					data-testid="check-wait"
				/>
				<span className="quiet">{t("100 to 5,000.")}</span>
			</label>
			{messages && !teammate && (
				<label className="check-option">
					<input type="checkbox" checked={hook.inCalls === true} onChange={(event) => onChange({ ...hook, inCalls: event.target.checked })} data-testid="check-in-calls" />
					<span>{t("In voice calls too, where it delays every answer")}</span>
				</label>
			)}
			{answers && !held && !teammate && <p className="quiet" data-testid="check-no-calls">{t("It doesn't run in voice calls: spoken words can't be taken back. Hold the answer to check calls too.")}</p>}
			{covers && !teammate && <p className="quiet">{t("It runs in voice calls too, so nobody gets around it by phone.")}</p>}
		</fieldset>
	);
}
