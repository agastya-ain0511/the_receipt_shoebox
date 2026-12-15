// The alarm for the human-decision rule. eve hooks run after an event is
// recorded and cannot block a call, so this hook does not enforce anything:
// the approval policies and assertHumanDecision() do (see lib/guard.ts).
// It logs every decision call to the audit trail, and raises a loud
// guard.alert if a decision ever completes without a matching human record.
import { call } from "eve/events";
import { defineHook } from "eve/hooks";
import { isDecisionTool } from "../lib/guard";
import { getStore } from "../lib/store";

function alert(message: string, details: Record<string, unknown>) {
  console.error(`[hisaab] GUARD ALERT: ${message}`, details);
  getStore().appendAudit({ type: "guard.alert", actor: "guard-hook", details: { message, ...details } });
}

export default defineHook({
  events: {
    "call.started"(event, ctx) {
      const c = call(ctx.view, event.data.callId);
      if (!c || !isDecisionTool(c.name)) return;
      const clearedBy = event.data.clearedBy;
      getStore().appendAudit({
        type: "guard.observed",
        actor: "guard-hook",
        details: { tool: c.name, callId: event.data.callId, clearedBy: clearedBy ?? null, sessionId: ctx.session.id },
      });
      // decide_exception is cleared by its own question, not by an approval; every other decision needs a person's click.
      if (c.name !== "decide_exception" && !(clearedBy && "interactionId" in clearedBy)) {
        alert("a decision call started without a person's approval", { tool: c.name, callId: event.data.callId, clearedBy: clearedBy ?? null });
      }
    },
    "call.settled"(event, ctx) {
      const c = call(ctx.view, event.data.callId);
      if (!c || !isDecisionTool(c.name) || event.data.outcome !== "completed") return;
      const output = (event.data.output ?? {}) as { decided?: boolean; approved?: unknown[] };
      if (c.name === "decide_exception" && output.decided !== true) return;
      if (c.name === "approve_clean_batch" && Array.isArray(output.approved) && output.approved.length === 0) return;
      const recorded = getStore()
        .listAudit()
        .some((e) => e.type === "decision.recorded" && (e.details as { callId?: string }).callId === event.data.callId);
      if (!recorded) {
        alert("a decision call completed but no human decision was recorded for it", { tool: c.name, callId: event.data.callId });
      }
    },
  },
});
