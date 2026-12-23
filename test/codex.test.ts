import { describe, expect, it } from "vitest";
import halto from "../nodes/Halto/Halto.node.json";
import trigger from "../nodes/HaltoTrigger/HaltoTrigger.node.json";

/**
 * What n8n's review accepts in a node's codex file (it refused `subcategories` on 23 Dec 2026). Its scanner wants
 * `subcategories` for the "AI" category, so the nodes are in "Development" only: that passes both.
 */
const DOCUMENTED = ["node", "nodeVersion", "codexVersion", "categories", "resources", "alias"];

describe("codex files", () => {
  it.each([halto, trigger])("$node passes both n8n's review and its scanner", (codex) => {
    expect(Object.keys(codex).filter((k) => !DOCUMENTED.includes(k))).toEqual([]);
    expect(codex.categories).toEqual(["Development"]);
  });
});
