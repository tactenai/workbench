import { describe, expect, it } from "vitest";
import type { Connector } from "../../connectors/api.ts";
import type { Hook } from "./api.ts";
import { connectorProblem, move, newCheck, tidyChecks, toolProblem } from "./checks.ts";

const connector = (change: Partial<Connector>, live: Partial<NonNullable<Connector["live"]>> = {}): Connector =>
	({ id: "con_1", name: "rules", title: "Rules", state: "published", live: { url: "", auth: { kind: "none" }, tools: ["check"], agents: ["ti"], tool_defs: [], ...live }, ...change }) as Connector;

describe("what can be a check", () => {
	it("a published connector with a shared sign-in, assigned to the agent", () => {
		expect(connectorProblem(connector({}), "ti")).toBeUndefined();
		expect(connectorProblem(connector({}, { auth: { kind: "api_key" } }), "ti")).toBeUndefined();
		expect(connectorProblem(connector({ state: "disabled" }), "ti")).toBe("not published");
		expect(connectorProblem(connector({ state: "draft", live: null }), "ti")).toBe("not published");
		expect(connectorProblem(connector({}, { auth: { kind: "oauth_user" } }), "ti")).toBe("each person signs in to it");
		expect(connectorProblem(connector({}), "assistant")).toBe("not assigned to this agent");
	});

	it("only a tool that says it only reads", () => {
		expect(toolProblem({ name: "a", input_schema: {}, annotations: { readOnlyHint: true } })).toBeUndefined();
		expect(toolProblem({ name: "a", input_schema: {}, annotations: { readOnlyHint: false } })).toBeDefined();
		expect(toolProblem({ name: "a", input_schema: {} })).toBeDefined();
	});
});

describe("editing checks", () => {
	it("starts a tool check on Stop, and leaves a message check's choice open", () => {
		expect(newCheck("before_tool_call", []).onFailure).toBe("block");
		expect(newCheck("before_prompt", [])).not.toHaveProperty("onFailure");
	});

	it("never names two the same, after one was removed too", () => {
		const second = newCheck("before_prompt", [newCheck("before_prompt", [])]);
		expect(second.id).toBe("check-2");
		expect(newCheck("before_prompt", [second]).id).toBe("check-3");
	});

	it("moves one, and stops at either end", () => {
		const hooks = [newCheck("before_prompt", [])];
		hooks.push(newCheck("before_prompt", hooks));
		expect(move(hooks, 1, -1).map((h) => h.id)).toEqual(["check-2", "check-1"]);
		expect(move(hooks, 0, -1)).toEqual(hooks);
		expect(move(hooks, 1, 1)).toEqual(hooks);
	});

	it("saves only what a check's point has, without blank lines", () => {
		const hook: Hook = { id: "a", on: "before_tool_call", connector: "con_1", tool: "check", match: [" crm:* ", "", "crm:*"], arguments: [""], timeoutMs: 1500, onFailure: "block", inCalls: true };
		expect(tidyChecks([hook])).toEqual([{ id: "a", on: "before_tool_call", connector: "con_1", tool: "check", match: ["crm:*"], onFailure: "block" }]);
		expect(tidyChecks([{ ...hook, on: "before_prompt" }])).toEqual([{ id: "a", on: "before_prompt", connector: "con_1", tool: "check", onFailure: "block", inCalls: true }]);
	});

	it("keeps an answer check's calls only while it holds, and leaves them open until they're chosen", () => {
		const hook: Hook = { ...newCheck("on_final_answer", []), connector: "con_1", tool: "check" };
		expect(hook).not.toHaveProperty("onFailure");
		const plain = { id: "check-1", on: "on_final_answer", connector: "con_1", tool: "check" };
		expect(tidyChecks([{ ...hook, inCalls: true }])).toEqual([plain]);
		expect(tidyChecks([{ ...hook, hold: true }])).toEqual([{ ...plain, hold: true }]);
		expect(tidyChecks([{ ...hook, hold: true, inCalls: false }])).toEqual([{ ...plain, hold: true, inCalls: false }]);
	});
});
