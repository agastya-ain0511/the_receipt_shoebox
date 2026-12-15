import { defineTool } from "eve/tools";
import { z } from "zod";
import { estimateFare } from "../lib/calc";

export default defineTool({
  description:
    "Expected fare range for a local trip (auto, e-rickshaw or cab) on a known Ludhiana route, from Hisaab's distance table. Returns known: false for routes not in the table.",
  inputSchema: z.object({
    from: z.string().min(1),
    to: z.string().min(1),
    mode: z.enum(["auto", "e-rickshaw", "cab"]),
  }),
  label: { start: ({ from, to }) => `Estimate fare ${from} to ${to}` },
  async execute(input) {
    return estimateFare(input);
  },
});
