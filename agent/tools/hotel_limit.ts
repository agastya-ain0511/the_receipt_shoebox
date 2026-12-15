import { defineTool } from "eve/tools";
import { z } from "zod";
import { hotelLimit } from "../lib/calc";

export default defineTool({
  description:
    "Calculate a hotel stay against the per-night limit for a city and grade. Returns the limit, the overage per night and in total, who decides an exception, and the three manager options with amounts. Use this for every hotel number you mention; never work it out yourself.",
  inputSchema: z.object({
    city: z.string().min(1),
    grade: z.enum(["S1", "S2"]),
    nights: z.number().positive(),
    amountPerNight: z.number().nonnegative(),
  }),
  label: { start: ({ city }) => `Check hotel limit for ${city}` },
  async execute(input) {
    return hotelLimit(input);
  },
});
