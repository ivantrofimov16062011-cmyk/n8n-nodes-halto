import { describe, expect, it } from "vitest";
import halto from "../nodes/Halto/Halto.node.json";
import trigger from "../nodes/HaltoTrigger/HaltoTrigger.node.json";

/** The fields n8n documents for a node's codex file: its review refuses any other (0.4.0 had `subcategories`, 23 Dec 2026). */
const DOCUMENTED = ["node", "nodeVersion", "codexVersion", "categories", "resources", "alias"];

describe("codex files", () => {
  it.each([halto, trigger])("$node has only the fields n8n documents", (codex) => {
    expect(Object.keys(codex).filter((k) => !DOCUMENTED.includes(k))).toEqual([]);
    expect(codex.categories).toEqual(["AI", "Development"]);
  });
});
