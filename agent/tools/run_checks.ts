import { defineTool } from "eve/tools";
import { z } from "zod";
import { claimView, recheck } from "../lib/claims";
import { employeeOf } from "../lib/ctx";
import { getStore } from "../lib/store";

export default defineTool({
  description:
    "Re-run every policy check on the caller's claim and return each line with its flags. Severity 'fix' means the employee can sort it out now; 'judgement' goes to a person; 'info' is a note.",
  inputSchema: z.object({ claimId: z.string().optional() }),
  label: { start: () => "Run the checks" },
  async execute({ claimId }, ctx) {
    const me = employeeOf(ctx);
    const store = getStore();
    const claim = claimId
      ? store.getClaim(claimId)
      : store.listClaims({ employeeId: me.id, status: ["draft"] }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!claim || claim.employeeId !== me.id) throw new Error(claimId ? `No claim ${claimId} for ${me.name}.` : `${me.name} has no draft claim yet.`);
    return claimView(recheck(claim));
  },
});
