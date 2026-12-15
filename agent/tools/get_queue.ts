import { defineTool } from "eve/tools";
import { z } from "zod";
import { reviewerOf } from "../lib/ctx";
import { queue } from "../lib/views";

export default defineTool({
  description:
    "Finance and managers only: submitted claims in two lanes, Needs judgement (sorted by how much attention each needs) and Clean, with totals per lane, plus approved claims waiting for payment. Managers see their own team. Personal-purchase details are hidden.",
  inputSchema: z.object({}),
  label: { start: () => "Open the claims queue" },
  async execute(_input, ctx) {
    return queue(reviewerOf(ctx));
  },
});
