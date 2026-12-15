// A scripted stand-in for the model, for checking the eve wiring (tools,
// approvals, the guard, the hook) without a model key. Only used when both
// EVE_DEV=1 (set by `eve dev` / `eve eval`) and HISAAB_DEV_DRIVER=1.
//
// Send "/call <tool> <json input>" and it calls that tool; after a tool
// result it replies with the result as JSON. It never decides anything.
import { mockModel } from "eve/evals";

export const devDriverModel = mockModel({
  modelId: "hisaab-dev-driver",
  provider: "hisaab-dev",
  respond: ({ messages, lastUserMessage, toolResults }) => {
    const last = messages[messages.length - 1];
    if (last?.role === "tool" && toolResults.length > 0) {
      const r = toolResults[toolResults.length - 1]!;
      return `${r.isError ? "TOOL ERROR" : "TOOL RESULT"} ${r.name}: ${JSON.stringify(r.output)}`;
    }
    const m = /^\/call\s+([a-z_]+)\s*(\{[\s\S]*\})?\s*$/.exec(lastUserMessage?.trim() ?? "");
    if (!m) return "dev driver: send /call <tool> <json>";
    return { toolCalls: [{ name: m[1]!, input: m[2] ? JSON.parse(m[2]) : {} }] };
  },
});
