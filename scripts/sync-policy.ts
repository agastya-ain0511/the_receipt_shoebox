// Copies the machine-readable block of agent/skills/travel-policy.md into
// agent/lib/data/policy.json, which the tools import. Runs before dev, build
// and test, so the skill text and the tool numbers can't drift apart.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parsePolicyMarkdown } from "../agent/lib/policy-parse";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillPath = `${root}agent/skills/travel-policy.md`;
const outPath = `${root}agent/lib/data/policy.json`;

const policy = parsePolicyMarkdown(readFileSync(skillPath, "utf8"));
const next = `${JSON.stringify(policy, null, 2)}\n`;
let current = "";
try {
  current = readFileSync(outPath, "utf8");
} catch {
  // first run
}
if (current !== next) {
  writeFileSync(outPath, next);
  console.log(`sync-policy: updated ${outPath} from the policy skill (${policy.version}).`);
} else {
  console.log(`sync-policy: policy.json already matches the skill (${policy.version}).`);
}
