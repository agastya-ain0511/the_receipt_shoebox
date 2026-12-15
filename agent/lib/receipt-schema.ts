// The receipt reader's output contract: strict JSON, a confidence for every
// field, `candidates` instead of a guess when a value is ambiguous.
import { z } from "zod";

const conf = z.number().min(0).max(1);

const readField = <T extends z.ZodType>(value: T) =>
  z.object({
    value: value.nullable().describe("null when unreadable or ambiguous; never invent a value"),
    confidence: conf,
    candidates: z.array(value).optional().describe("every plausible reading when ambiguous, e.g. [2300, 3200]"),
  });

export const ReceiptReadingSchema = z.object({
  vendor: readField(z.string()),
  date: readField(z.string().describe("YYYY-MM-DD")),
  total: readField(z.number()),
  gst: readField(z.number()),
  city: readField(z.string()),
  lineItems: z.array(
    z.object({
      description: z.string(),
      amount: z.number().nullable(),
      confidence: conf,
      kind: z.enum(["alcohol", "food", "medicine", "room", "tax", "service", "fuel", "recharge", "other"]).optional(),
    }),
  ),
  receiptType: readField(z.enum(["fuel", "hotel", "restaurant", "pharmacy", "mobile_recharge", "transport_ticket", "stationery", "other"])),
  language: readField(z.string().describe("ISO code: en, hi, pa, ...")),
  nights: readField(z.number()).optional(),
  ratePerNight: readField(z.number()).optional(),
  headcount: readField(z.number()).optional(),
  notes: z.string().optional(),
});

export type ReceiptReadingParsed = z.infer<typeof ReceiptReadingSchema>;
