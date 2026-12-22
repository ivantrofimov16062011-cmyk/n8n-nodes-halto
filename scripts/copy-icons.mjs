// n8n loads icons relative to the compiled files: dist/icons next to dist/nodes and dist/credentials.
import { cpSync, readdirSync } from "node:fs";
cpSync("icons", "dist/icons", { recursive: true });
// Each node's catalogue file (its category, search words and documentation links) sits beside its compiled code.
for (const node of readdirSync("nodes")) cpSync(`nodes/${node}/${node}.node.json`, `dist/nodes/${node}/${node}.node.json`);
