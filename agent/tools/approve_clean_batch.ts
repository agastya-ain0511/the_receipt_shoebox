import { defineTool } from "eve/tools";
import { z } from "zod";
import { formatInr, round2 } from "../lib/calc";
import { claimView } from "../lib/claims";
import { approveCleanBatch } from "../lib/decisions";
import { assertHumanDecision, decisionRequestPolicy, decisionResponsePolicy } from "../lib/guard";
import { getStore } from "../lib/store";

export default defineTool({
  description:
    "Finance only: request approval of the Clean lane in one go. Pass the claimIds from get_queue's clean lane, so only the claims finance has seen are approved. eve shows one Approve/Deny button; nothing is approved until finance presses Approve. Claims that left the clean lane meanwhile are skipped.",
  inputSchema: z.object({ claimIds: z.array(z.string()).min(1) }),
  approval: {
    request: decisionRequestPolicy("approve_clean_batch"),
    response: decisionResponsePolicy("approve_clean_batch"),
    prompt: ({ input }) => {
      const ids = (input.claimIds as string[]) ?? [];
      const store = getStore();
      const clean = ids.map((id) => store.getClaim(id)).filter((c) => c && c.status === "submitted" && c.lane === "clean");
      const total = round2(clean.reduce((s, c) => s + claimView(c!).claimableTotal, 0));
      return `Approve ${clean.length} clean claim${clean.length === 1 ? "" : "s"}, ${formatInr(total)} in total?`;
    },
  },
  label: { start: ({ claimIds }) => `Ask to approve ${claimIds.length} clean claims` },
  async execute({ claimIds }, ctx) {
    const store = getStore();
    const claims = claimIds.map((id) => store.getClaim(id)).filter((c) => !!c) as NonNullable<ReturnType<typeof store.getClaim>>[];
    const decider = assertHumanDecision({ responder: ctx.approval?.responder, action: "approve_clean_batch", claims, callId: ctx.callId });
    return approveCleanBatch(decider, ctx.approval!.responder.principalId, claimIds, ctx.callId);
  },
});
