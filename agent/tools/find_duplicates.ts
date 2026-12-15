import { defineTool } from "eve/tools";
import { z } from "zod";
import { callerOf } from "../lib/ctx";
import { candidateFromLine, candidateFromReceipt, findDuplicates } from "../lib/duplicates";
import { getStore } from "../lib/store";

export default defineTool({
  description:
    "Check whether a receipt was already claimed, by image fingerprint (exact copies, crops, re-compressed and rotated photos) plus vendor, date and amount. Pass the imageId from read_receipt, or a lineId already on a claim. Returns exact, likely or possible matches with reasons. run_checks already does this for every line; use this to explain a match.",
  inputSchema: z.object({
    imageId: z.string().optional(),
    lineId: z.string().optional(),
  }),
  label: { start: () => "Look for duplicates" },
  async execute({ imageId, lineId }, ctx) {
    const caller = callerOf(ctx);
    const store = getStore();
    const all = store.listClaims();
    let candidate;
    if (lineId) {
      const owner = all.find((c) => c.lines.some((l) => l.id === lineId));
      if (!owner || (owner.employeeId !== caller.id && caller.role === "employee")) throw new Error(`No line ${lineId} you can check.`);
      candidate = candidateFromLine(owner.lines.find((l) => l.id === lineId)!);
    } else if (imageId) {
      const receipt = store.getReceipt(imageId);
      if (!receipt) throw new Error(`No receipt ${imageId}. Read it with read_receipt first.`);
      candidate = candidateFromReceipt(receipt);
    } else {
      throw new Error("Pass an imageId or a lineId.");
    }
    const matches = findDuplicates(candidate, all, { employeeId: caller.id, excludeLineId: lineId });
    // Employees see their own claims; other people's claims are only "another claim".
    return {
      matches: matches.map((m) =>
        m.sameEmployee || caller.role !== "employee"
          ? m
          : { level: m.level, claimId: "another claim", lineId: "", sameEmployee: false, claimStatus: m.claimStatus, visualDistance: m.visualDistance, reasons: m.reasons },
      ),
    };
  },
});
