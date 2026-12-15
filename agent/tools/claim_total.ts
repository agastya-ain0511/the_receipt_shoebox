import { defineTool } from "eve/tools";
import { z } from "zod";
import { claimTotal } from "../lib/calc";

export default defineTool({
  description:
    "Add up bill lines, subtract excluded lines (for example drinks), and give the per-head amount when a headcount is given. Use this for every total or per-head number you mention; never work it out yourself.",
  inputSchema: z.object({
    lines: z.array(z.object({ amount: z.number(), label: z.string().optional() })).min(1),
    excluded: z.array(z.object({ amount: z.number(), label: z.string().optional() })).optional(),
    headcount: z.number().int().positive().optional(),
    perHeadLimit: z.number().positive().optional(),
  }),
  label: { start: () => "Add up the bill" },
  async execute(input) {
    return claimTotal(input);
  },
});
