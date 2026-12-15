import { describe, expect, it } from "vitest";
import { OntologyClient, workbenchModules } from "../kit/ontology.ts";
import { confirmDraft, confirmGroup, groupDrafts, isGroup, loadDrafts, personID, undoable, undoDone } from "./drafts.ts";

const descriptor = (module: string) => ({ module, version: 1, object_types: {}, action_types: {}, restricted: [], interfaces: [], events: {}, tenant: { revision: 1 } });

/**
 * Recorded answers from two modules with drafts, and one that's down. Collab lists auto_apply, so what agents did there
 * comes from GET /v1/done; property doesn't, so only its undoable actions are known, from GET /v1/undo.
 */
function modules(confirmAnswers: Record<string, unknown>[] = [], undoAnswers: Record<string, unknown>[] = []) {
	const calls: string[] = [];
	const answers: Record<string, unknown> = {
		"GET /api/modules/collab/v1/module": { id: "collab", api_version: 1, features: ["attention", "ontology", "auto_apply"] },
		"GET /api/modules/collab/v1/ontology": descriptor("collab"),
		"GET /api/modules/collab/v1/proposals": {
			proposals: [
				{ id: "prp_1", action: "work_item.send", object: "collab:work_item:wi_1", revision: 2, params: { to: "auth:user:usr_bob" }, agent: "agent-ti", created_at: "2026-11-27T09:00:00Z", expires_at: "2026-12-04T09:00:00Z" },
				{ id: "prp_2", action: "work_item.comment", object: "collab:work_item:wi_2", revision: 1, params: { body: "Done" }, agent: "agent-ti", created_at: "2026-11-27T08:00:00Z", expires_at: "2026-12-04T08:00:00Z" },
			],
		},
		"GET /api/modules/collab/v1/done": {
			done: [
				// Applied without asking, because the person let their assistant: it can't be undone.
				{ id: "done_2", action: "work_item.comment", object: "collab:work_item:wi_2", agent: "svc_agent-ti", created_at: "2026-11-27T07:30:00Z" },
				{ id: "done_1", action: "work_item.create", object: "collab:work_item:wi_3", agent: "svc_agent-ti", created_at: "2026-11-27T07:00:00Z", undo_id: "undo_1", undo_expires_at: "2099-11-28T07:00:00Z" },
				// The person undid it: the module keeps it, with when.
				{ id: "done_3", action: "work_item.create", object: "collab:work_item:wi_4", agent: "svc_agent-ti", created_at: "2026-11-27T07:45:00Z", undone_at: "2026-11-27T07:50:00Z" },
				// Its window ran out: no undo ID, and not undone.
				{ id: "done_0", action: "work_item.create", object: "collab:work_item:wi_5", agent: "svc_agent-ti", created_at: "2026-11-27T06:30:00Z" },
			],
		},
		"POST /api/modules/collab/v1/objects/resolve": {
			objects: [
				{ ref: "collab:work_item:wi_1", type: "work_item", title: "Quote for Contoso", actions: [] },
				{ ref: "collab:work_item:wi_3", type: "work_item", title: "Book the venue", actions: [] },
			],
		},
		"GET /api/modules/collab/v1/objects/work_item/wi_1": { ref: "collab:work_item:wi_1", type: "work_item", title: "Quote for Contoso", revision: 3, properties: {}, actions: [] },
		"GET /api/modules/property/v1/module": { id: "property", api_version: 1, features: ["ontology"] },
		"GET /api/modules/property/v1/ontology": descriptor("property"),
		"GET /api/modules/property/v1/proposals": {
			proposals: [{ id: "prp_9", action: "followup.create", params: { title: "Call back" }, agent: "agent-ti", created_at: "2026-11-27T10:00:00Z", expires_at: "2026-12-04T10:00:00Z" }],
		},
		"GET /api/modules/property/v1/undo": {
			undo: [
				{ id: "undo_9", action: "followup.create", object: "property:followup:f1", agent: "svc_agent-ti", created_at: "2026-11-27T06:00:00Z", expires_at: "2099-11-28T06:00:00Z" },
				// The person made this one themselves, so it isn't what an agent did for them.
				{ id: "undo_8", action: "followup.create", object: "property:followup:f2", created_at: "2026-11-27T11:00:00Z", expires_at: "2099-11-28T11:00:00Z" },
			],
		},
		"GET /api/modules/knowledge/v1/module": { id: "knowledge", api_version: 1, features: [] },
	};
	const fetch = async (input: string, init?: RequestInit) => {
		const key = `${init?.method ?? "GET"} ${input}`;
		calls.push(init?.body ? `${key} ${init.body}` : key);
		if (key.endsWith("/confirm")) {
			const next = confirmAnswers.shift() ?? {};
			const status = typeof next.status === "number" ? next.status : 200;
			return new Response(JSON.stringify(next.body ?? { object: null }), { status });
		}
		if (key.startsWith("POST /api/modules/collab/v1/undo/")) {
			const next = undoAnswers.shift() ?? {};
			const status = typeof next.status === "number" ? next.status : 200;
			return new Response(JSON.stringify(next.body ?? { object: null }), { status });
		}
		if (input.startsWith("/api/modules/automations")) return new Response("down", { status: 503 });
		const answer = answers[key];
		return answer === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(answer), { status: 200 });
	};
	const client = new OntologyClient({ modules: workbenchModules(["automations", "collab", "knowledge", "property"]), fetch });
	return { client, calls };
}

describe("every module's drafts in one place", () => {
	it("lists them newest first, with their records, and names a module that didn't answer", async () => {
		const { client } = modules();
		const { drafts, failed } = await loadDrafts(client);
		expect(drafts.map((d) => d.proposal.id)).toEqual(["prp_9", "prp_1", "prp_2"]);
		expect(drafts.map((d) => d.module)).toEqual(["property", "collab", "collab"]);
		expect(drafts[1]?.resolved?.title).toBe("Quote for Contoso");
		// A record the person can't read now still shows as its reference.
		expect(drafts[2]?.resolved).toBeUndefined();
		expect(failed).toEqual(["automations"]);
	});

	it("narrows to the drafts about one record", async () => {
		const { client } = modules();
		const { drafts } = await loadDrafts(client, "collab:work_item:wi_1");
		expect(drafts.map((d) => d.proposal.id)).toEqual(["prp_1"]);
	});

	it("says when a record changed since its draft, and confirms it anyway with the current revision", async () => {
		const { client, calls } = modules([{ status: 409, body: { error: "stale_revision", message: "" } }, {}]);
		const draft = (await loadDrafts(client)).drafts[1];
		if (draft === undefined) throw new Error("no draft");
		const first = await confirmDraft(client, draft);
		expect(first).toEqual({ done: false, stale: true, revision: 3 });
		expect(await confirmDraft(client, draft, 3)).toEqual({ done: true });
		expect(calls.filter((call) => call.includes("/confirm"))).toEqual([
			"POST /api/modules/collab/v1/proposals/prp_1/confirm {}",
			'POST /api/modules/collab/v1/proposals/prp_1/confirm {"revision":3}',
		]);
	});

	it("passes on any other refusal", async () => {
		const { client } = modules([{ status: 403, body: { error: "forbidden", message: "" } }]);
		const draft = (await loadDrafts(client)).drafts[1];
		if (draft === undefined) throw new Error("no draft");
		await expect(confirmDraft(client, draft)).rejects.toMatchObject({ code: "forbidden" });
	});

	it("knows a person's reference", () => {
		expect(personID("auth:user:usr_bob")).toBe("usr_bob");
		expect(personID("collab:work_item:wi_1")).toBeUndefined();
		expect(personID(3)).toBeUndefined();
	});
});

describe("what agents did, to undo", () => {
	it("lists what an agent did, undoable or not, with its record, and leaves out what the person did themselves or undid", async () => {
		const { client, calls } = modules();
		const { done } = await loadDrafts(client);
		// done_3 was undone, so it's not there; done_0's window ran out, so it is, without Undo.
		expect(done.map((d) => d.entry.id)).toEqual(["done_2", "done_1", "done_0", "undo_9"]);
		expect(done.map((d) => undoable(d.entry))).toEqual([false, true, false, true]);
		expect((await loadDrafts(client, "collab:work_item:wi_4")).done).toEqual([]);
		expect(done[1]?.resolved?.title).toBe("Book the venue");
		// A module that lists only ontology is asked what can be undone; one that lists auto_apply, what was done.
		expect(calls).toContain("GET /api/modules/collab/v1/done");
		expect(calls).not.toContain("GET /api/modules/collab/v1/undo");
		expect(calls).toContain("GET /api/modules/property/v1/undo");
		expect((await loadDrafts(client, "collab:work_item:wi_1")).done).toEqual([]);
		expect((await loadDrafts(client, "collab:work_item:wi_3")).done.map((d) => d.entry.undo_id)).toEqual(["undo_1"]);
	});

	it("knows when an entry can no longer be undone", () => {
		const entry = { id: "d", action: "a", agent: "x", created_at: "2026-11-27T07:00:00Z", undo_id: "u", undo_expires_at: "2026-11-28T07:00:00Z" };
		expect(undoable(entry, Date.parse("2026-11-28T06:00:00Z"))).toBe(true);
		expect(undoable(entry, Date.parse("2026-11-28T08:00:00Z"))).toBe(false);
		expect(undoable({ ...entry, undo_id: undefined })).toBe(false);
	});

	it("undoes it, says when the module refuses, and counts one already gone as done", async () => {
		const { client, calls } = modules([], [{}, { status: 409, body: { error: "undo_conflict", message: "" } }, { status: 409, body: { error: "undo_expired", message: "" } }, { status: 403, body: { error: "forbidden", message: "" } }]);
		const item = (await loadDrafts(client)).done[1];
		if (item === undefined) throw new Error("nothing done");
		// One that can't be undone isn't sent.
		const applied = (await loadDrafts(client)).done[0];
		if (applied === undefined) throw new Error("nothing applied");
		expect(await undoDone(client, applied)).toEqual({ done: true });
		expect(await undoDone(client, item)).toEqual({ done: true });
		expect(await undoDone(client, item)).toEqual({ done: false, conflict: true });
		expect(await undoDone(client, item)).toEqual({ done: true });
		await expect(undoDone(client, item)).rejects.toMatchObject({ code: "forbidden" });
		expect(calls.filter((call) => call.startsWith("POST /api/modules/collab/v1/undo/"))[0]).toBe("POST /api/modules/collab/v1/undo/undo_1 {}");
	});
});

describe("groups of drafts", () => {
	const d = descriptor("collab");
	const draft = (id: string, at: string, group?: { id: string; title: string }) => ({
		module: "collab",
		descriptor: d,
		proposal: { id, action: "work_item.set_status", object: `collab:work_item:${id}`, params: { to: "done" }, agent: "agent-ti", created_at: at, expires_at: "2099-01-01T00:00:00Z", ...(group ? { group } : {}) },
	});
	const batch = { id: "group_1", title: "Close this week's tasks" };

	it("gathers a group's drafts into one entry where its newest was, oldest first inside", () => {
		// Newest first, as loadDrafts sorts them.
		const list = [draft("p4", "2026-12-05T10:03:00Z"), draft("p3", "2026-12-05T10:02:00Z", batch), draft("p2", "2026-12-05T10:01:00Z", batch), draft("p1", "2026-12-05T10:00:00Z")];
		const grouped = groupDrafts(list);
		expect(grouped.map((e) => (isGroup(e) ? `group:${e.drafts.map((x) => x.proposal.id).join(",")}` : e.proposal.id))).toEqual(["p4", "group:p2,p3", "p1"]);
	});

	it("answers the drafts Confirm all left open, and why", async () => {
		const calls: string[] = [];
		const fetch = async (input: string, init?: RequestInit) => {
			const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
			if (input.endsWith("/v1/module")) return json({ id: "collab", api_version: 1, features: ["ontology"] });
			if (input.endsWith("/v1/ontology")) return json(d);
			calls.push(`${init?.method ?? "GET"} ${input}`);
			return new Response(
				JSON.stringify({
					results: [
						{ proposal: "p2", object: { ref: "collab:work_item:p2" } },
						{ proposal: "p3", error: { code: "stale_revision", revision: 4 } },
						{ proposal: "p5", error: { code: "forbidden" } },
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		};
		const client = new OntologyClient({ modules: workbenchModules(["collab"]), fetch: fetch as typeof globalThis.fetch });
		await client.load();
		const group = { module: "collab", descriptor: d, group: batch, drafts: [draft("p2", "2026-12-05T10:01:00Z", batch), draft("p3", "2026-12-05T10:02:00Z", batch)] };
		const refused = await confirmGroup(client, group);
		expect(calls).toEqual(["POST /api/modules/collab/v1/proposals/groups/group_1/confirm"]);
		expect(refused).toEqual({ p3: { stale: true, revision: 4 }, p5: { stale: false, code: "forbidden" } });
	});
});
