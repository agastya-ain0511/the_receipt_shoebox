import { defineTool } from "eve/tools";
import { z } from "zod";
import { recordNoReceiptTrips } from "../lib/claims";
import { employeeOf } from "../lib/ctx";

export default defineTool({
  description:
    "Record local trips (auto, e-rickshaw, cab) that have no receipt as a no-receipt declaration. Each trip needs date, from, to, purpose and the fare. The checks compare each fare with the route estimate and the total with the per-trip and monthly limits. Pass lineId to add trips to an existing declaration.",
  inputSchema: z.object({
    trips: z
      .array(
        z.object({
          date: z.string().describe("YYYY-MM-DD"),
          from: z.string(),
          to: z.string(),
          purpose: z.string(),
          amount: z.number().positive(),
          mode: z.enum(["auto", "e-rickshaw", "cab"]),
        }),
      )
      .min(1),
    employeeNote: z.string().optional(),
    lineId: z.string().optional(),
    claimId: z.string().optional(),
  }),
  label: { start: ({ trips }) => `Record ${trips.length} trips without receipts` },
  async execute(input, ctx) {
    return recordNoReceiptTrips(employeeOf(ctx), input);
  },
});
