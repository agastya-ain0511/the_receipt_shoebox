import { defineTool } from "eve/tools";
import { z } from "zod";
import { removeLineItem } from "../lib/claims";
import { employeeOf } from "../lib/ctx";

export default defineTool({
  description:
    "Remove a line from the caller's draft claim, for example a duplicate that went in twice, a personal purchase, or a recharge covered by the phone allowance. Only after the employee agrees. The removal is logged for audit.",
  inputSchema: z.object({ lineId: z.string(), reason: z.string().min(1) }),
  label: { start: ({ lineId }) => `Remove ${lineId}` },
  async execute({ lineId, reason }, ctx) {
    return removeLineItem(employeeOf(ctx), lineId, reason);
  },
});
