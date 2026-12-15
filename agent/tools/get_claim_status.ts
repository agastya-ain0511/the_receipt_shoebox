import { defineTool } from "eve/tools";
import { z } from "zod";
import { claimStatus } from "../lib/claims";
import { employeeOf } from "../lib/ctx";

export default defineTool({
  description:
    "The caller's claims with their status and who each one is waiting on. Describe status this way ('waiting on your manager'); never say a claim is approved unless this says so.",
  inputSchema: z.object({ claimId: z.string().optional() }),
  label: { start: () => "Check claim status" },
  async execute({ claimId }, ctx) {
    return { claims: claimStatus(employeeOf(ctx), claimId) };
  },
});
