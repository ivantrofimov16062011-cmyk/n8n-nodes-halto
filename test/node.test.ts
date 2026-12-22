import { NodeApiError, NodeHelpers, Workflow, type IDataObject, type INode } from "n8n-workflow";
import { describe, expect, it } from "vitest";
import pkg from "../package.json";
import { Halto } from "../nodes/Halto/Halto.node";
import { HaltoTrigger } from "../nodes/HaltoTrigger/HaltoTrigger.node";

// The node as n8n runs it, on a made-up execution: n8n's review of 12 Nov 2026 asked for one regular node with Check and
// Protect as resources, optional fields in a collection, and a trigger that reports a removal that failed.
const node = { id: "1", name: "Halto", type: "n8n-nodes-halto.halto", typeVersion: 1, position: [0, 0], parameters: {} } as INode;

function run(params: IDataObject, answer: (req: IDataObject) => unknown, opts: { continueOnFail?: boolean; tool?: boolean } = {}) {
  const sent: IDataObject[] = [];
  const get = (name: string, _i: number, fallback?: unknown) => name.split(".").reduce<unknown>((o, k) => (o as IDataObject | undefined)?.[k], params) ?? fallback;
  const ctx = {
    getInputData: () => [{ json: { id: 7 } }],
    getCredentials: async () => ({ baseUrl: "https://halto.example/", apiKey: "hk_live_x" }),
    getNodeParameter: get,
    getNode: () => node,
    getExecutionId: () => "run-42",
    continueOnFail: () => !!opts.continueOnFail,
    isToolExecution: () => !!opts.tool,
    helpers: { httpRequestWithAuthentication: async (_cred: string, req: IDataObject) => (sent.push(req), answer(req)) },
  };
  return { sent, out: new Halto().execute.call(ctx as never) };
}
const check = { resource: "check", operation: "check", tool: "stripe", action: "refund", params: '{"amount": 40}' };
const protect = { resource: "protect", operation: "protect", content: "Hi, I'm maria@example.com", type: "email" };

describe("the package", () => {
  it("has one regular node and its trigger", () => {
    expect(pkg.n8n.nodes).toEqual(["dist/nodes/Halto/Halto.node.js", "dist/nodes/HaltoTrigger/HaltoTrigger.node.js"]);
  });
  it("has three outputs for Check and one for Protect", () => {
    // Worked out by n8n's own engine, from the saved node: one saved before there was a resource has Check's.
    const type = new Halto();
    const nodeTypes = { getByName: () => type, getByNameAndVersion: () => type, getKnownTypes: () => ({}) } as never;
    const outputs = (parameters: INode["parameters"]) => {
      const n = { ...node, parameters };
      const workflow = new Workflow({ nodes: [n], connections: {}, active: false, nodeTypes });
      return NodeHelpers.getNodeOutputs(workflow, workflow.getNode(n.name)!, type.description).map((o) => (typeof o === "string" ? o : o.displayName));
    };
    const decisions = ["Allowed", "Needs approval", "Blocked"];
    expect(outputs({ resource: "check" })).toEqual(decisions);
    expect(outputs({ tool: "stripe", action: "refund" })).toEqual(decisions);
    expect(outputs({ resource: "protect" })).toHaveLength(1);
  });
  it("shows only required fields and collections at the top level", () => {
    for (const p of new Halto().description.properties) {
      if (["options", "collection", "fixedCollection", "json"].includes(p.type)) continue;
      expect(p.required, p.name).toBe(true);
    }
  });
});

describe("Check and Protect in one node", () => {
  it("Check sends the action with the run's id and leaves by the decision's output", async () => {
    for (const [decision, at] of [["allow", 0], ["pending", 1], ["block", 2]] as const) {
      const r = run(check, () => ({ decision }));
      const out = await r.out;
      expect(out.map((o) => o.length)).toEqual([0, 1, 2].map((i) => (i === at ? 1 : 0)));
      expect(r.sent[0]).toMatchObject({ method: "POST", url: "https://halto.example/v1/check", body: { tool: "stripe", action: "refund", params: { amount: 40 }, session_id: "run-42" } });
    }
  });
  it("a workflow saved before there was a resource still checks", async () => {
    const old = { tool: check.tool, action: check.action, params: check.params };
    expect((await run(old, () => ({ decision: "allow" })).out)[0]).toHaveLength(1);
  });
  it("Protect cleans the text in the same run, and takes a sender and another session from Additional Fields", async () => {
    const r = run(protect, () => ({ content: "Hi, I'm [[EMAIL_K7Q2M]]" }));
    const out = await r.out;
    expect(out).toHaveLength(1);
    expect(out[0]![0]!.json).toMatchObject({ id: 7, halto: { content: "Hi, I'm [[EMAIL_K7Q2M]]" } });
    expect(r.sent[0]).toMatchObject({ url: "https://halto.example/v1/clean", body: { protect: true, type: "email", session_id: "run-42" } });
    const more = run({ ...protect, additionalFields: { origin: "maria@example.com", sessionId: "case-9" } }, () => ({ content: "x" }));
    await more.out;
    expect(more.sent[0]!.body).toMatchObject({ origin: "maria@example.com", session_id: "case-9" });
  });
  it("an error never lets an action through, nor the unprotected text", async () => {
    const down = () => {
      throw Object.assign(new Error("down"), { httpCode: "503" });
    };
    await expect(run(check, down).out).rejects.toThrow();
    await expect(run(protect, down).out).rejects.toThrow();
    const blocked = await run(check, down, { continueOnFail: true }).out;
    expect(blocked.map((o) => o.length)).toEqual([0, 0, 1]);
    const text = await run(protect, down, { continueOnFail: true }).out;
    expect(text[0]![0]!.json.halto).toMatchObject({ content: "", protection: "failed" });
    expect(JSON.stringify(text)).not.toContain("maria@example.com");
  });
});

describe("turning the trigger off", () => {
  const off = (fail?: object) => {
    const data: IDataObject = { hookId: "h-1", secret: "s" };
    const ctx = {
      getWorkflowStaticData: () => data,
      getCredentials: async () => ({ baseUrl: "https://halto.example", apiKey: "k" }),
      getNode: () => node,
      helpers: {
        httpRequestWithAuthentication: async () => {
          if (fail) throw Object.assign(new Error("failed"), fail);
          return { ok: true };
        },
      },
    };
    return { data, done: new HaltoTrigger().webhookMethods.default.delete.call(ctx as never) };
  };
  it("removes the hook, and one already gone counts as removed", async () => {
    for (const fail of [undefined, { httpCode: "404" }, { response: { status: 404 } }]) {
      const t = off(fail);
      expect(await t.done).toBe(true);
      expect(t.data).toEqual({});
    }
  });
  it("reports any other failure and keeps the hook's id for the next try", async () => {
    for (const fail of [{ httpCode: "401" }, { httpCode: "500" }, { response: { status: 503 } }, { code: "ECONNREFUSED" }]) {
      const t = off(fail);
      await expect(t.done).rejects.toBeInstanceOf(NodeApiError);
      expect(t.data).toEqual({ hookId: "h-1", secret: "s" });
    }
  });
});
