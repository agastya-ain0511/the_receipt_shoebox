import { defineTool } from "eve/tools";
import { z } from "zod";
import { submitClaim } from "../lib/claims";
import { employeeOf } from "../lib/ctx";

export default defineTool({
  description:
    "Submit the caller's draft claim. If lines still need a fix it refuses and lists them; only use submitAnyway with the employee's own note when they can't fix something (it then goes to a person). Otherwise the claim lands in the Clean lane or the Needs judgement lane. Submitting never approves anything.",
  inputSchema: z.object({
    claimId: z.string(),
    submitAnyway: z.boolean().optional(),
    note: z.string().optional(),
  }),
  label: { start: ({ claimId }) => `Submit ${claimId}` },
  async execute({ claimId, submitAnyway, note }, ctx) {
    return submitClaim(employeeOf(ctx), claimId, { submitAnyway, note });
  },
});
