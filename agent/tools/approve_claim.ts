import { defineTool } from "eve/tools";
import { z } from "zod";
import { formatInr } from "../lib/calc";
import { claimView } from "../lib/claims";
import { approveClaim } from "../lib/decisions";
import { assertHumanDecision, decisionRequestPolicy, decisionResponsePolicy } from "../lib/guard";
import { personById } from "../lib/hr";
import { getStore } from "../lib/store";

export default defineTool({
  description:
    "Request approval of one submitted claim at its claimable total (worked out by code). Finance or the claimant's manager only. eve then shows an Approve/Deny button: nothing is approved until an eligible person presses Approve. Claims with an exception over a limit use decide_exception instead.",
  inputSchema: z.object({ claimId: z.string() }),
  approval: {
    request: decisionRequestPolicy("approve_claim"),
    response: decisionResponsePolicy("approve_claim"),
    prompt: ({ input }) => {
      const claim = getStore().getClaim(String(input.claimId));
      if (!claim) return `Approve claim ${String(input.claimId)}?`;
      return `Approve ${formatInr(claimView(claim).claimableTotal)} for claim ${claim.id} (${personById(claim.employeeId)?.name ?? claim.employeeId})?`;
    },
  },
  label: { start: ({ claimId }) => `Ask to approve ${claimId}` },
  async execute({ claimId }, ctx) {
    const store = getStore();
    const claim = store.getClaim(claimId);
    const decider = assertHumanDecision({ responder: ctx.approval?.responder, action: "approve_claim", claims: claim ? [claim] : [], callId: ctx.callId });
    return approveClaim(decider, ctx.approval!.responder.principalId, claimId, ctx.callId);
  },
});
