import { defineTool } from "eve/tools";
import { z } from "zod";
import { rejectClaim } from "../lib/decisions";
import { assertHumanDecision, decisionRequestPolicy, decisionResponsePolicy } from "../lib/guard";
import { personById } from "../lib/hr";
import { getStore } from "../lib/store";

export default defineTool({
  description:
    "Request rejection of a submitted claim, with the reason the person gave. Finance or the claimant's manager only. eve shows an Approve/Deny button; nothing is rejected until an eligible person presses it.",
  inputSchema: z.object({ claimId: z.string(), reason: z.string().min(3) }),
  approval: {
    request: decisionRequestPolicy("reject_claim"),
    response: decisionResponsePolicy("reject_claim"),
    prompt: ({ input }) => {
      const claim = getStore().getClaim(String(input.claimId));
      return `Reject claim ${String(input.claimId)}${claim ? ` (${personById(claim.employeeId)?.name ?? claim.employeeId})` : ""}? Reason: ${String(input.reason)}`;
    },
  },
  label: { start: ({ claimId }) => `Ask to reject ${claimId}` },
  async execute({ claimId, reason }, ctx) {
    const claim = getStore().getClaim(claimId);
    const decider = assertHumanDecision({ responder: ctx.approval?.responder, action: "reject_claim", claims: claim ? [claim] : [], callId: ctx.callId });
    return rejectClaim(decider, ctx.approval!.responder.principalId, claimId, reason, ctx.callId);
  },
});
