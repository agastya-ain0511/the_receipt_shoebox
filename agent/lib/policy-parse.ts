import { z } from "zod";

/** The categories Hisaab knows. Kept in the policy skill so finance can edit them. */
export const PolicySchema = z.object({
  version: z.string(),
  sampleValuesPendingFinanceConfirmation: z.boolean(),
  currency: z.literal("INR"),
  confidenceThreshold: z.number().min(0).max(1),
  hotel: z.object({
    S1: z.record(z.string(), z.number().positive()).refine((v) => typeof v.default === "number", {
      message: "hotel.S1 needs a 'default' limit",
    }),
    S2AddOn: z.number().nonnegative(),
  }),
  meals: z.object({
    teamPerHead: z.number().positive(),
    clientEntertainmentPerHead: z.number().positive(),
  }),
  alcohol: z.object({ reimbursable: z.boolean() }),
  localConveyance: z.object({
    noReceiptMaxPerTrip: z.number().positive(),
    noReceiptMaxPerMonth: z.number().positive(),
  }),
  exceptions: z.object({ financeHeadOverageAbove: z.number().nonnegative() }),
  categories: z.array(z.string()).min(1),
});

export type Policy = z.infer<typeof PolicySchema>;

/**
 * Pulls the single ```json block under "## Machine-readable values" out of the
 * policy skill and validates it. Throws with a clear message if the block is
 * missing, duplicated or invalid, so a bad edit by finance fails loudly.
 */
export function parsePolicyMarkdown(markdown: string): Policy {
  const section = markdown.split(/^## Machine-readable values\s*$/m)[1];
  if (section === undefined) {
    throw new Error('Policy skill has no "## Machine-readable values" section.');
  }
  const blocks = [...section.matchAll(/```json\s*\n([\s\S]*?)\n```/g)];
  if (blocks.length !== 1) {
    throw new Error(`Policy skill must have exactly one json block, found ${blocks.length}.`);
  }
  const raw: unknown = JSON.parse(blocks[0]![1]!);
  return PolicySchema.parse(raw);
}
