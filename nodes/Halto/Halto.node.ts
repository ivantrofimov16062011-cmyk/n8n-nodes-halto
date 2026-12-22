import {
  NodeApiError,
  NodeConnectionTypes,
  NodeOperationError,
  type IDataObject,
  type IExecuteFunctions,
  type IHttpRequestMethods,
  type INodeExecutionData,
  type INodeType,
  type INodeTypeDescription,
  type JsonObject,
} from "n8n-workflow";
import { checkAndMaybeWait, checkBaseUrl, outputFor, parseParams, protectBody, resultForModel, type Requester } from "./logic";

const CHECK = { show: { resource: ["check"] } };
const PROTECT = { show: { resource: ["protect"] } };

/**
 * One node for both sides of an AI agent (n8n allows one regular node per package):
 * - Check goes right before a risky node (send email, refund, delete…). Items leave through Allowed, Needs approval or
 *   Blocked, so the risky node only runs on Allowed.
 * - Protect goes between what the agent reads and the AI step. The AI gets the text with hidden instructions removed and
 *   personal and confidential data as placeholders ([[EMAIL_K7Q2M]]). Check later hands the real values to the tool in
 *   final_params, only where they may go.
 */
export class Halto implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Halto",
    name: "halto",
    icon: { light: "file:../../icons/halto.svg", dark: "file:../../icons/halto.dark.svg" },
    group: ["transform"],
    version: 1,
    subtitle: '={{$parameter["resource"] === "protect" ? "protect: " + $parameter["type"] : "check: " + $parameter["tool"] + "." + $parameter["action"]}}',
    description: "Check what your AI agent is about to do, and keep personal data away from its model",
    defaults: { name: "Halto" },
    // AI Agent nodes can call it as a tool: "ask Halto before doing X".
    usableAsTool: true,
    inputs: [NodeConnectionTypes.Main],
    // Check has an output per decision; Protect hands every item on.
    outputs:
      '={{ $parameter["resource"] === "protect" ? [{ type: "main" }] : [{ type: "main", displayName: "Allowed" }, { type: "main", displayName: "Needs approval" }, { type: "main", displayName: "Blocked" }] }}',
    credentials: [{ name: "haltoApi", required: true }],
    properties: [
      {
        displayName: "Resource",
        name: "resource",
        type: "options",
        noDataExpression: true,
        default: "check",
        options: [
          { name: "Check", value: "check", description: "What the agent is about to do" },
          { name: "Protect", value: "protect", description: "What the agent is about to read" },
        ],
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        displayOptions: CHECK,
        default: "check",
        options: [
          {
            name: "Check Action",
            value: "check",
            action: "Check action before it runs",
            description: "Ask Halto whether the agent may do this: the item leaves through Allowed, Needs approval or Blocked",
          },
        ],
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        displayOptions: PROTECT,
        default: "protect",
        options: [
          {
            name: "Protect Text",
            value: "protect",
            action: "Protect text before an AI reads it",
            description: "Replace personal and confidential data with placeholders and remove hidden instructions",
          },
        ],
      },
      {
        displayName: "Tool",
        name: "tool",
        displayOptions: CHECK,
        type: "string",
        default: "gmail",
        required: true,
        description: "The system the agent wants to use, e.g. gmail, stripe, hubspot",
        placeholder: "e.g. gmail",
      },
      {
        displayName: "Action",
        name: "action",
        displayOptions: CHECK,
        type: "string",
        default: "send_email",
        required: true,
        description: "What it wants to do, e.g. send_email, refund, delete_contact",
        placeholder: "e.g. send_email",
      },
      {
        displayName: "Parameters (JSON)",
        name: "params",
        displayOptions: CHECK,
        type: "json",
        required: true,
        default: '{\n  "to": "",\n  "subject": "",\n  "body": ""\n}',
        description: "The action's details. Halto reads recipients, amounts and text from here to apply your rules.",
      },
      {
        displayName: "What the Agent Read",
        name: "contentSources",
        displayOptions: CHECK,
        type: "fixedCollection",
        typeOptions: { multipleValues: true },
        placeholder: "Add Content",
        default: {},
        description: "The email, web page or form the agent read before this step. Halto checks it for hidden instructions (prompt injection).",
        options: [
          {
            name: "source",
            displayName: "Content",
            values: [
              {
                displayName: "Type",
                name: "type",
                type: "options",
                default: "email",
                options: [
                  { name: "Document", value: "document" },
                  { name: "Email", value: "email" },
                  { name: "Form", value: "form" },
                  { name: "Message", value: "message" },
                  { name: "Review", value: "review" },
                  { name: "Web Page", value: "web" },
                ],
              },
              { displayName: "From", name: "origin", type: "string", default: "", description: "Sender address or URL" },
              { displayName: "Content", name: "content", type: "string", typeOptions: { rows: 4 }, default: "" },
            ],
          },
        ],
      },
      {
        displayName: "Wait for Approval (Minutes)",
        name: "waitMinutes",
        displayOptions: CHECK,
        type: "number",
        typeOptions: { minValue: 0, maxValue: 60 },
        default: 0,
        required: true,
        description:
          "0 = don't wait: items that need a human leave through Needs approval at once. More than 0 = keep this run open until someone approves (then Allowed) or rejects (then Blocked). For long waits use the Halto Trigger node instead.",
      },
      {
        displayName: "Additional Fields",
        name: "additionalFields",
        displayOptions: CHECK,
        type: "collection",
        placeholder: "Add Field",
        default: {},
        options: [
          { displayName: "Session ID", name: "sessionId", type: "string", default: "={{$execution.id}}", description: "Links checks of one run, so content read earlier taints later actions" },
          { displayName: "Cost", name: "cost", type: "number", default: 0, description: "Estimated cost of the action, for budgets" },
        ],
      },
      {
        displayName: "Text the AI Will Read",
        name: "content",
        type: "string",
        displayOptions: PROTECT,
        typeOptions: { rows: 6 },
        default: "",
        required: true,
        description: "The email, web page, document or record your AI is about to read. For a whole record, use an expression that turns it into text.",
      },
      {
        displayName: "Type",
        name: "type",
        type: "options",
        displayOptions: PROTECT,
        default: "email",
        required: true,
        options: [
          { name: "Data From an App (CRM, Database…)", value: "api" },
          { name: "Document", value: "document" },
          { name: "Email", value: "email" },
          { name: "Form", value: "form" },
          { name: "Message", value: "message" },
          { name: "Review", value: "review" },
          { name: "Web Page", value: "web" },
        ],
      },
      {
        displayName: "Additional Fields",
        name: "additionalFields",
        type: "collection",
        displayOptions: PROTECT,
        placeholder: "Add Field",
        default: {},
        options: [
          { displayName: "From", name: "origin", type: "string", default: "", description: "Sender address or URL" },
          {
            displayName: "Session ID",
            name: "sessionId",
            type: "string",
            default: "={{$execution.id}}",
            description: "Links this text to the checks of the same run, so an action right after reading something suspicious gets a closer look. Left out: this run.",
          },
        ],
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const credentials = await this.getCredentials("haltoApi");
    const base = checkBaseUrl(credentials.baseUrl);
    if ("error" in base) throw new NodeOperationError(this.getNode(), base.error);
    return this.getNodeParameter("resource", 0, "check") === "protect" ? protect.call(this, base.url) : check.call(this, base.url);
  }
}

/** One authenticated call to Halto; what goes wrong is reported on the item it was for. */
async function call(ctx: IExecuteFunctions, itemIndex: number, method: IHttpRequestMethods, url: string, body?: IDataObject): Promise<JsonObject> {
  try {
    return (await ctx.helpers.httpRequestWithAuthentication.call(ctx, "haltoApi", { method, url, body, json: true })) as JsonObject;
  } catch (err) {
    throw new NodeApiError(ctx.getNode(), err as JsonObject, { itemIndex });
  }
}

async function check(this: IExecuteFunctions, baseUrl: string): Promise<INodeExecutionData[][]> {
  const items = this.getInputData();
  const outputs: INodeExecutionData[][] = [[], [], []];
  // Called by an AI Agent as a tool, the answer goes to the AI's model: then it gets the decision and the reason only,
  // never the real values behind placeholders (final_params). Older n8n versions lack isToolExecution.
  const toolMode = typeof this.isToolExecution === "function" ? this.isToolExecution() : this.getNode().type.endsWith("Tool");

  for (let i = 0; i < items.length; i++) {
    const request: Requester = (method, path, body) => call(this, i, method, `${baseUrl}${path}`, body as IDataObject | undefined);
    try {
      let params: Record<string, unknown>;
      try {
        params = parseParams(this.getNodeParameter("params", i, "{}"));
      } catch (err) {
        throw new NodeOperationError(this.getNode(), (err as Error).message, { itemIndex: i });
      }
      const sources = (this.getNodeParameter("contentSources.source", i, []) as IDataObject[]).map((s) => ({
        type: String(s.type ?? "email"),
        origin: String(s.origin ?? ""),
        content: String(s.content ?? ""),
      }));
      const extra = this.getNodeParameter("additionalFields", i, {}) as IDataObject;
      const { output, result } = await checkAndMaybeWait(
        request,
        {
          tool: this.getNodeParameter("tool", i) as string,
          action: this.getNodeParameter("action", i) as string,
          params,
          sessionId: String(extra.sessionId ?? this.getExecutionId() ?? ""),
          contentSources: sources,
          cost: typeof extra.cost === "number" ? extra.cost : undefined,
        },
        { waitMinutes: this.getNodeParameter("waitMinutes", i, 0) as number },
      );
      outputs[outputFor(output, toolMode)]!.push({ json: { ...items[i]!.json, halto: (toolMode ? resultForModel(result) : result) as IDataObject }, pairedItem: { item: i } });
    } catch (err) {
      if (this.continueOnFail()) {
        // Fail closed: an error never lets the action through.
        outputs[outputFor(2, toolMode)]!.push({ json: { ...items[i]!.json, halto: { decision: "block", reason: (err as Error).message } }, pairedItem: { item: i } });
        continue;
      }
      // An existing NodeOperationError passes through unchanged; an API error keeps its messages.
      throw new NodeOperationError(this.getNode(), err as Error, { itemIndex: i });
    }
  }
  return outputs;
}

async function protect(this: IExecuteFunctions, baseUrl: string): Promise<INodeExecutionData[][]> {
  const items = this.getInputData();
  const out: INodeExecutionData[] = [];
  for (let i = 0; i < items.length; i++) {
    try {
      const extra = this.getNodeParameter("additionalFields", i, {}) as IDataObject;
      const body = protectBody({
        content: String(this.getNodeParameter("content", i, "")),
        type: String(this.getNodeParameter("type", i, "email")),
        origin: String(extra.origin ?? ""),
        // The run's id unless another one was given: without a session the check after this text couldn't know what was read.
        sessionId: String(extra.sessionId ?? this.getExecutionId() ?? ""),
      });
      const result = await call(this, i, "POST", `${baseUrl}/v1/clean`, body as IDataObject);
      out.push({ json: { ...items[i]!.json, halto: result as IDataObject }, pairedItem: { item: i } });
    } catch (err) {
      if (this.continueOnFail()) {
        // Fail closed: without Halto's answer the AI gets no text at all, never the unprotected original.
        out.push({ json: { ...items[i]!.json, halto: { content: "", protection: "failed", error: (err as Error).message } }, pairedItem: { item: i } });
        continue;
      }
      throw new NodeOperationError(this.getNode(), err as Error, { itemIndex: i });
    }
  }
  return [out];
}
