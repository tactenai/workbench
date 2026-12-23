import type { Language } from "../../lib/i18n.tsx";
import { ApiError } from "../../lib/api.ts";
import { type CodeEvent, type Condition, createWorkGroup, getWorkGroup, putWorkGroupMember, setCharter, setWorkflow, type StageOutputs, type WorkGroup } from "../collab/api.ts";
import { DEFAULT_AUTONOMY } from "../collab/coordinator.ts";
import { COORDINATOR_INSTRUCTIONS, createTeammate, finishTeammate, getIntake, listIntakeAutomations, listTeammates, newRunnerKey, putIntake, type Teammate } from "./teammates.ts";

/**
 * A team is its work group: its members, its workflow with what each stage hands on, its charter, and the agent teammates
 * whose intake is the work group. No service keeps a team record. New work group makes those parts over the existing routes, with the
 * admin's own token, in the order the workspace's add-team-handoffs design sets, each step checked first so it can run again.
 */

type Text = Record<Language, string>;

export type RoleKey = "builder" | "reviewer" | "tester" | "coordinator";
/** code: its instructions work in the team's repository, so its agent has to run beside the code, with a runner. */
export type TemplateRole = { key: RoleKey; name: Text; instructions: Text; code: boolean };
type TemplateOutput = { key: string; type: "string" | "number" | "boolean" | "link"; title: Text; enum?: string[]; required: boolean };
export type TemplateStage = {
	id: string;
	name: Text;
	/** A role's teammate, or the team's lead. */
	holder: RoleKey | "lead";
	on_changes?: string;
	guide: Text;
	skip_when?: Text;
	outputs?: TemplateOutput[];
	/** Gates, as collab keeps them: off unless set. */
	people_only?: boolean;
	not_held_by?: string[];
	pass_if?: Condition[];
	/** The code host events that move a task at this stage, once the work group connects GitHub. */
	code_events?: CodeEvent[];
};
export type TemplateId = "software" | "blank";
/**
 * `approval` is the last stage a person holds, which New team puts in place of the template's last stage when the admin
 * asks for "A person approves before merge"; without it, agents run every stage.
 */
export type TeamTemplate = { id: TemplateId; label: Text; description: Text; roles: TemplateRole[]; stages: TemplateStage[]; approval?: TemplateStage; rounds: number; charter: Text };

const lines = (...text: string[]) => text.join("\n");

/** Role instructions say what to do, not where the item goes or what to hand on: the workflow and its stages' outputs say that. */
const ROLES: TemplateRole[] = [
	{
		key: "builder",
		code: true,
		name: { en: "Builder", zh: "开发" },
		instructions: {
			en: lines(
				"You build. Make the change the item asks for, with tests, and run them.",
				"Open a pull request on the item's branch, and comment on the item what you changed and how you checked it.",
				"When it comes back with changes, fix what was found on the same branch.",
				"If the item is unclear, ask whoever can answer before you build.",
			),
			zh: lines(
				"你负责开发。按任务要求完成修改，补上测试并运行。",
				"在任务的分支上提交拉取请求，并在任务里说明改了什么、怎么验证的。",
				"任务被退回修改时，在同一分支上修复所指出的问题。",
				"任务不清楚时，先向能回答的人提问，再动手。",
			),
		},
	},
	{
		key: "reviewer",
		code: true,
		name: { en: "Reviewer", zh: "审查" },
		instructions: {
			en: lines(
				"You review. Read the pull request on the item's branch with gh pr diff and git log.",
				"Comment on the pull request with gh pr review --comment, and write one comment on the item with what you found.",
				"At Merge, merge the pull request with gh pr merge once its checks pass. With GitHub connected, the merge passes the stage; without it, pass after merging. If they fail, send it back with what failed.",
			),
			zh: lines(
				"你负责代码审查。用 gh pr diff 和 git log 阅读任务分支上的拉取请求。",
				"用 gh pr review --comment 在拉取请求上留言，并在任务里写一条评论，说明你发现的问题。",
				"到合并阶段时，检查通过后用 gh pr merge 合并拉取请求。连接了 GitHub 时，合并即通过本阶段；未连接时，合并后再通过。检查失败就退回并说明失败的内容。",
			),
		},
	},
	{
		key: "tester",
		code: true,
		name: { en: "Tester", zh: "测试" },
		instructions: {
			en: lines(
				"You test. Run the full and end-to-end tests on the item's branch.",
				"Add tests that are missing, commit them and push.",
				"Comment on the item what you ran and what passed or failed.",
			),
			zh: lines("你负责测试。在任务分支上运行完整测试和端到端测试。", "补上缺少的测试，提交并推送。", "在任务里说明运行了哪些测试、哪些通过、哪些失败。"),
		},
	},
	{
		// Holds no stage: it leads the workflow, so it gets what needs the lead, and a person only once its budget is spent.
		key: "coordinator",
		code: false,
		name: { en: "Coordinator", zh: "协调员" },
		instructions: COORDINATOR_INSTRUCTIONS,
	},
];

const RESULT = ["passed", "failed"];
/** Build and Test pass only on passed tests: collab refuses a pass that says failed. */
const PASSED: Condition = { field: "output.tests", in: ["passed"] };

export const TEMPLATES: TeamTemplate[] = [
	{
		id: "software",
		label: { en: "Software delivery", zh: "软件交付" },
		description: {
			en: "Build, Review, Test and Merge, run by a builder, a reviewer and a tester, with a coordinator as lead that a person backs up. Tests must pass, and the reviewer never reviews its own change.",
			zh: "开发、审查、测试、合并四个阶段，由开发、审查、测试三个智能体完成，协调员担任负责人，由一位人员兜底。测试必须通过，审查者不会审查自己的修改。",
		},
		roles: ROLES,
		rounds: 3,
		stages: [
			{
				id: "stg_build",
				name: { en: "Build", zh: "开发" },
				holder: "builder",
				guide: { en: "Make the change with tests, and open a pull request on the item's branch.", zh: "完成修改并补上测试，在任务分支上提交拉取请求。" },
				outputs: [
					{ key: "pull_request", type: "link", title: { en: "Pull request", zh: "拉取请求" }, required: true },
					{ key: "tests", type: "string", title: { en: "Tests", zh: "测试" }, enum: RESULT, required: true },
				],
				pass_if: [PASSED],
			},
			{
				id: "stg_review",
				name: { en: "Review", zh: "审查" },
				holder: "reviewer",
				on_changes: "stg_build",
				guide: { en: "Review the pull request. Pass with your findings, or send it back with what to fix.", zh: "审查拉取请求。通过时写明审查意见，否则退回并说明要改什么。" },
				outputs: [{ key: "findings", type: "string", title: { en: "Findings", zh: "审查意见" }, required: true }],
				not_held_by: ["stg_build"],
				code_events: ["checks_failed"],
			},
			{
				id: "stg_test",
				name: { en: "Test", zh: "测试" },
				holder: "tester",
				on_changes: "stg_build",
				guide: { en: "Run the full and end-to-end tests on the branch.", zh: "在分支上运行完整测试和端到端测试。" },
				skip_when: { en: "Only docs changed", zh: "只改了文档" },
				outputs: [
					{ key: "tests", type: "string", title: { en: "Test result", zh: "测试结果" }, enum: RESULT, required: true },
					{ key: "summary", type: "string", title: { en: "Summary", zh: "总结" }, required: true },
				],
				pass_if: [PASSED],
				code_events: ["checks_failed"],
			},
			{
				id: "stg_merge",
				name: { en: "Merge", zh: "合并" },
				holder: "reviewer",
				on_changes: "stg_build",
				guide: {
					en: "Merge the pull request once its checks pass. With GitHub connected, the merge passes this stage; without it, pass after merging. If the checks fail, send it back with what failed.",
					zh: "检查通过后合并拉取请求。连接了 GitHub 时，合并即通过本阶段；未连接时，合并后再点通过。检查失败就退回并说明失败的内容。",
				},
				code_events: ["merged"],
			},
		],
		approval: {
			id: "stg_approve",
			name: { en: "Approve", zh: "批准" },
			holder: "lead",
			on_changes: "stg_build",
			guide: {
				en: "Check what each stage handed on, then merge the pull request. With GitHub connected, the merge passes this stage; without it, pass after merging.",
				zh: "检查各阶段的交付，然后合并拉取请求。连接了 GitHub 时，合并即通过本阶段；未连接时，合并后再点通过。",
			},
			people_only: true,
			not_held_by: ["stg_build"],
			code_events: ["merged"],
		},
		charter: {
			en: lines(
				"Done means: the change is in a pull request on the item's branch, its tests pass, it was reviewed and tested end to end, and it was merged.",
				"Keep each pull request small and about one item.",
				"Say on the item what you did and how you checked it.",
				"When something is unclear, ask with a question rather than guess.",
			),
			zh: lines(
				"完成的标准：修改在任务分支的拉取请求里，测试通过，经过审查和端到端测试，并已合并。",
				"每个拉取请求保持小而专注于一项任务。",
				"在任务里说明你做了什么、怎么验证的。",
				"有不清楚的地方，提问，不要猜。",
			),
		},
	},
	{
		id: "blank",
		label: { en: "Blank", zh: "空白" },
		description: { en: "A work group with its people, and no workflow or agents yet.", zh: "只有成员的工作小组，暂无工作流和智能体。" },
		roles: [],
		rounds: 3,
		stages: [],
		charter: { en: "", zh: "" },
	},
];

export const templateOf = (id: TemplateId) => TEMPLATES.find((each) => each.id === id) as TeamTemplate;

/** A role as the admin set it in the form: its teammate's name, the platform agent it's built on, and its instructions. */
export type RolePlan = { key: RoleKey; name: string; agent: string; external: boolean; instructions: string };
/** Everything New work group makes. `list` is the work group once it's made, so a retry finishes it. */
export type TeamPlan = { ref: string; template: TemplateId; language: Language; name: string; lead: string; people: string[]; roles: RolePlan[]; list?: string; approve?: boolean };

/** A template's stages, with its person approval in place of the last stage when asked for. */
export const stagesOf = (template: TeamTemplate, approve = false): TemplateStage[] =>
	approve && template.approval !== undefined ? [...template.stages.slice(0, -1), template.approval] : template.stages;

/**
 * The workflow a template saves, with each role's holder. A team with a coordinator has it as the lead, with `lead`, the
 * person who made the team, to escalate to; a person-held stage, such as Approve, is still that person's.
 */
export function workflowOf(template: TeamTemplate, language: Language, holders: Record<string, string>, lead: string, approve = false) {
	const coordinator = holders.coordinator;
	return {
		rounds: template.rounds,
		lead: coordinator ?? lead,
		...(coordinator === undefined ? {} : { escalate_to: lead, autonomy: DEFAULT_AUTONOMY }),
		auto_start: true,
		stages: stagesOf(template, approve).map((stage) => ({
			id: stage.id,
			name: stage.name[language],
			holders: [stage.holder === "lead" ? lead : (holders[stage.holder] ?? "")],
			guide: stage.guide[language],
			...(stage.on_changes === undefined ? {} : { on_changes: stage.on_changes }),
			...(stage.skip_when === undefined ? {} : { skip_when: stage.skip_when[language] }),
			...(stage.outputs === undefined ? {} : { outputs: outputsOf(stage.outputs, language) }),
			...(stage.people_only === true ? { people_only: true } : {}),
			...(stage.not_held_by === undefined ? {} : { not_held_by: stage.not_held_by }),
			...(stage.pass_if === undefined ? {} : { pass_if: stage.pass_if }),
			...(stage.code_events === undefined ? {} : { code_events: stage.code_events }),
		})),
	};
}

function outputsOf(outputs: TemplateOutput[], language: Language): StageOutputs {
	return {
		type: "object",
		properties: Object.fromEntries(outputs.map((output) => [output.key, { type: output.type, title: output.title[language], ...(output.enum === undefined ? {} : { enum: output.enum }) }])),
		order: outputs.map((output) => output.key),
		required: outputs.filter((output) => output.required).map((output) => output.key),
	};
}

/** What a team still lacks: the template's roles no member fills, its workflow, its charter. */
export type Missing = { roles: TemplateRole[]; workflow: boolean; charter: boolean };

const isTemplate = (id: string | undefined): id is TemplateId => TEMPLATES.some((each) => each.id === id);

/**
 * Compares a work group with the template it was made from, by what collab keeps: its `template`, and each member's
 * `team_role`. So any admin, in any browser, sees the same, and a renamed teammate still fills its role. A work group
 * with no template (or one made before templates were recorded) lacks nothing.
 */
export function missingParts(list: WorkGroup, language: Language): Missing {
	if (!isTemplate(list.template)) return { roles: [], workflow: false, charter: false };
	const template = templateOf(list.template);
	const filled = new Set((list.members ?? []).flatMap((member) => (member.team_role === undefined || member.team_role === "" ? [] : [member.team_role])));
	return {
		// A team whose workflow a person already leads lacks no coordinator: one would lead nothing.
		roles: template.roles.filter((role) => !filled.has(role.key) && !(role.key === "coordinator" && list.workflow !== undefined && list.workflow.lead_kind !== "agent")),
		workflow: template.stages.length > 0 && list.workflow === undefined,
		charter: template.charter[language] !== "" && list.charter === undefined,
	};
}

export const isComplete = (missing: Missing) => missing.roles.length === 0 && !missing.workflow && !missing.charter;

/** The plan that finishes a work group: its missing roles with their template's defaults, on the agent that fits each. `lead` is the caller, if no one else can be. */
export function finishPlan(list: WorkGroup, language: Language, lead: string, choices: AgentChoice[]): TeamPlan | undefined {
	if (!isTemplate(list.template)) return undefined;
	const missing = missingParts(list, language);
	return {
		ref: "",
		template: list.template,
		language,
		name: list.name,
		// The workflow's lead, its person to escalate to when an agent leads it, or, before it was saved, the work group's
		// first owner who's a person: who made the team.
		lead: (list.workflow?.lead_kind === "agent" ? list.workflow.escalate_to : list.workflow?.lead) ?? list.members?.find((member) => member.role === "owner" && !member.user_id.startsWith("acc_"))?.user_id ?? lead,
		people: [],
		list: list.id,
		roles: missing.roles.map((role) => {
			const agent = choices.find((choice) => choice.name === defaultAgent(choices, role));
			return { key: role.key, name: role.name[language], agent: agent?.name ?? "", external: agent?.external === true, instructions: role.instructions[language] };
		}),
	};
}

/**
 * Makes a team, or finishes one, in the design's order: the work group (with its template, and a client_ref so a retry
 * returns the same one), the lead and people, each role's teammate with the work group as who may send it work and its
 * `team_role` on the work group, the workflow, the charter. Each step makes only what's missing, so running it again on a
 * complete team changes nothing. onList hears the work group's ID as soon as it's made.
 */
export async function makeTeam(
	tenant: string,
	plan: TeamPlan,
	onStep: (step: string) => void = () => {},
	onList: (id: string) => void = () => {},
): Promise<{ list: WorkGroup; teammates: Record<string, Teammate> }> {
	const template = templateOf(plan.template);
	onStep("list");
	const id = plan.list ?? (await createWorkGroup(plan.name, plan.ref, plan.template)).id;
	onList(id);
	let list = await getWorkGroup(id);
	onStep("people");
	const roles = new Map((list.members ?? []).map((member) => [member.user_id, member.role]));
	if (roles.get(plan.lead) !== "owner") await putWorkGroupMember(id, plan.lead, "owner");
	for (const person of plan.people) if (!roles.has(person) && person !== plan.lead) await putWorkGroupMember(id, person, "member");

	const holders: Record<string, string> = {};
	const made: Record<string, Teammate> = {};
	const teammates = await listTeammates();
	for (const role of plan.roles) {
		onStep(`role:${role.key}`);
		const filling = (list.members ?? []).find((member) => member.team_role === role.key);
		let teammate = filling === undefined ? undefined : teammates.find((one) => one.state !== "removed" && one.account === filling.user_id);
		if (teammate === undefined) {
			teammate = await createTeammate({ tenant, agent: role.agent, title: role.name, manager: plan.lead, unit: "", instructions: role.instructions, everyone: false, external: role.external });
			teammates.push(teammate);
		} else {
			await finishTeammate(teammate, { everyone: false, notify: plan.lead, external: role.external });
		}
		if (filling?.user_id !== teammate.account) await putWorkGroupMember(id, teammate.account, "member", role.key);
		const intake = await getIntake(teammate.account);
		if (!intake.everyone && !intake.work_groups.includes(id)) await putIntake({ ...intake, user_id: teammate.account, work_groups: [...intake.work_groups, id] });
		holders[role.key] = teammate.account;
		made[role.key] = teammate;
		list = await getWorkGroup(id);
	}
	if (template.stages.length > 0 && list.workflow === undefined) {
		onStep("workflow");
		// Roles made by an earlier attempt hold their stages too.
		for (const member of list.members ?? []) if (member.team_role !== undefined && holders[member.team_role] === undefined) holders[member.team_role] = member.user_id;
		await setWorkflow(id, workflowOf(template, plan.language, holders, plan.lead, plan.approve === true));
	}
	const charter = template.charter[plan.language];
	if (charter !== "" && list.charter === undefined) {
		onStep("charter");
		await setCharter(id, charter);
	}
	return { list: await getWorkGroup(id), teammates: made };
}

/** A platform agent as New work group offers it: only the ones that may be teammates. */
export type AgentChoice = { name: string; title?: string; external?: boolean };

/**
 * The agent a role starts on: one that runs beside the code for a role whose instructions work in the repository, one
 * that runs in t10 for any other, or the first there is.
 */
export function defaultAgent(choices: AgentChoice[], role: TemplateRole | undefined): string {
	const fits = choices.find((choice) => (choice.external === true) === (role?.code === true));
	return (fits ?? choices[0])?.name ?? "";
}

/** Whether a role's instructions need the repository but its agent runs in t10, where there's none. */
export const needsRepository = (role: TemplateRole | undefined, agent: AgentChoice | undefined) => role?.code === true && agent !== undefined && agent.external !== true;

const slug = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

/** The folder a repository URL clones into by default, such as payments for git@github.com:acme/payments.git. */
export function repoName(repository: string): string {
	const last = repository.trim().replace(/\/+$/, "").split(/[/:]/).pop() ?? "";
	return slug(last.replace(/\.git$/, "")) || "repo";
}

/**
 * One script that starts a team's runners on one machine. Each teammate gets its own clone, since a runner keeps its
 * worktrees beside its clone and two runners can't share them, and their branches meet at origin.
 */
export function runnerScript(origin: string, repository: string, runners: { name: string; key: string }[]): string {
	const repo = repository.trim();
	const base = repoName(repo);
	const lines = [`export T10_URL=${origin}`, `REPO=${repo === "" ? "<your repository's clone URL>" : repo}`, ""];
	for (const runner of runners) {
		const folder = `${base}-${slug(runner.name) || "teammate"}`;
		lines.push(`# ${runner.name}`, `[ -d ${folder} ] || git clone "$REPO" ${folder}`, `T10_RUNNER_KEY=${runner.key} t10-runner -repo ${folder} &`, "");
	}
	lines.push("wait");
	return lines.join("\n");
}

/** Makes a runner key for each external teammate that isn't hosted by t10, revoking any it had: the keys come back this once. */
export async function makeRunnerKeys(teammates: Teammate[]): Promise<Record<string, string>> {
	const keys: Record<string, string> = {};
	for (const teammate of teammates) {
		const automation = (await listIntakeAutomations(teammate.account)).find((each) => each.target === "external");
		if (automation === undefined) continue;
		try {
			keys[teammate.account] = (await newRunnerKey(automation.id)).key;
		} catch (error) {
			// One t10 hosts runs in its tasks' environments, with no runner key.
			if (error instanceof ApiError && error.status === 409 && error.code === "hosted") continue;
			throw error;
		}
	}
	return keys;
}
