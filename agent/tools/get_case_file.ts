import { defineTool } from "eve/tools";
import { z } from "zod";
import { reviewerOf } from "../lib/ctx";
import { caseFile } from "../lib/views";

export default defineTool({
  description:
    "Finance and managers only: the case file for one claim: headline, lines, problems (what's wrong, the rule, how to fix), calculations from the tools, evidence, the exception options with amounts, Hisaab's one-line view (always ending 'The decision is yours.'), decisions so far and the audit trail. Personal-purchase details are hidden.",
  inputSchema: z.object({ claimId: z.string() }),
  label: { start: ({ claimId }) => `Open case file ${claimId}` },
  async execute({ claimId }, ctx) {
    return caseFile(reviewerOf(ctx), claimId);
  },
});
