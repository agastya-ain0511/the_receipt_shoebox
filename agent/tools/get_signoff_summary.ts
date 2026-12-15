import { defineTool } from "eve/tools";
import { z } from "zod";
import { reviewerOf } from "../lib/ctx";
import { signoffSummary } from "../lib/views";

export default defineTool({
  description:
    "Managers and finance: a plain summary of what they'd be signing off, per claim: lines and amounts, what was flagged, what the employee already fixed, and open exceptions. Omit claimId for every submitted claim they can see. Personal-purchase details are hidden.",
  inputSchema: z.object({ claimId: z.string().optional() }),
  label: { start: () => "Prepare the sign-off summary" },
  async execute({ claimId }, ctx) {
    return signoffSummary(reviewerOf(ctx), claimId);
  },
});
