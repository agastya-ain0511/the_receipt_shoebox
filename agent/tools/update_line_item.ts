import { defineTool } from "eve/tools";
import { z } from "zod";
import { updateLineItem } from "../lib/claims";
import { employeeOf } from "../lib/ctx";

export default defineTool({
  description:
    "Fix a line on the caller's draft claim with what the employee told you, then re-run the checks. Every change is logged for audit. Examples: set clientName and clientOrg; change category to 'Meals – Team'; set amountConfirmedByEmployee: true with claimedAmount when the employee confirms an amount the reader couldn't read; set proof: 'payment_sms' with a new imageId for a payment SMS screenshot; set confirmedNotDuplicate when the employee says a similar bill is a different one; set exceptionReason when they explain an overage.",
  inputSchema: z.object({
    lineId: z.string(),
    category: z.string().optional(),
    description: z.string().optional(),
    claimedAmount: z.number().nonnegative().optional(),
    amountConfirmedByEmployee: z.boolean().optional(),
    date: z.string().optional(),
    dateConfirmedByEmployee: z.boolean().optional(),
    vendor: z.string().optional(),
    city: z.string().optional(),
    nights: z.number().positive().optional(),
    ratePerNight: z.number().positive().optional(),
    headcount: z.number().int().positive().optional(),
    clientName: z.string().optional(),
    clientOrg: z.string().optional(),
    samplesFor: z.string().optional(),
    employeeNote: z.string().optional(),
    exceptionReason: z.string().optional(),
    proof: z.enum(["receipt", "payment_sms", "declaration", "employee_confirmed"]).optional(),
    confirmedNotDuplicate: z.boolean().optional(),
    imageId: z.string().optional(),
  }),
  label: { start: ({ lineId }) => `Update ${lineId}` },
  async execute({ lineId, ...patch }, ctx) {
    return updateLineItem(employeeOf(ctx), lineId, patch);
  },
});
