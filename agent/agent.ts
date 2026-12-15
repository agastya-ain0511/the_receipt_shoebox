import { defineAgent } from "eve";
import { agentDecisionGate } from "./lib/guard";

// The agent is named "hisaab" after package.json.
export default defineAgent({
  description: "Hisaab checks expense claims at submission, fixes routine problems with the employee, and leaves every decision to a person.",
  // Vision-capable; reads the employee's photos and writes the messages. Numbers come from tools.
  model: "anthropic/claude-sonnet-5.5",
  // Set explicitly so builds don't need to fetch the AI Gateway model catalog.
  modelContextWindowTokens: 200_000,
  // Hisaab handles money: no shell, file, web or root-copy tools (see docs/eve-notes.md).
  defaultTools: false,
  tool: false,
  // Agent-wide gate: any decision tool requested by an employee (or an unknown caller) is denied before it starts.
  approval: agentDecisionGate,
});
