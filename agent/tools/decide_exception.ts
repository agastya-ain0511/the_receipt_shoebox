// The manager's decision on an exception over a limit (for example Rakesh's
// wedding-season hotel). The three options and their amounts are computed in
// code; the amount that gets approved comes from the person's button press, or
// from the number they type for "another amount". Never from the model.
//
// eve doesn't give workflow tools ctx.approval, so the human check uses the
// question's `responder`, inside the step that records the decision.
import { defineWorkflowTool } from "eve/tools";
import { z } from "zod";
import { formatInr } from "../lib/calc";
import { decideException, DecisionError } from "../lib/decisions";
import { assertHumanDecision, decisionRequestPolicy, GuardError } from "../lib/guard";
import { personById } from "../lib/hr";
import { getStore } from "../lib/store";
import { exceptionLines } from "../lib/views";

export default defineWorkflowTool({
  description:
    "Ask the eligible person (the claimant's manager, or the finance head above the threshold) to decide an exception over a limit. Shows buttons: approve in full, approve up to the cap, approve another amount, or don't approve. The amount comes from the person's choice, never from you. Managers and finance only; employees are refused.",
  inputSchema: z.object({ claimId: z.string(), lineId: z.string().optional() }),
  // Employees are denied before anything runs; for managers and finance the question itself is the human step.
  approval: decisionRequestPolicy("decide_exception", "not-applicable"),
  label: { start: ({ claimId }) => `Ask for a decision on ${claimId}` },
  async execute({ claimId, lineId }, ctx) {
    "use workflow";
    const prep = await prepareException(claimId, lineId ?? null);
    if (!prep.ok) return { decided: false, reason: prep.reason };

    const answer = await ctx.ask({
      title: prep.title,
      prompt: prep.prompt,
      options: [
        { id: "full", label: prep.fullLabel, style: "primary" },
        { id: "cap", label: prep.capLabel },
        { id: "other", label: "Approve another amount" },
        { id: "reject", label: "Don't approve this line", style: "danger" },
      ],
    });
    if (answer.status !== "answered" || !answer.optionId) return { decided: false, reason: "No decision was made." };

    let amount: number | null = null;
    let reason: string | undefined;
    if (answer.optionId === "full") amount = prep.full;
    if (answer.optionId === "cap") amount = prep.cap;
    if (answer.optionId === "reject") amount = 0;
    if (answer.optionId === "other") {
      const typed = await ctx.ask({
        prompt: `Type the amount to approve for this line, in rupees (between ₹0 and ${prep.fullLabelAmount}).`,
        display: "text",
        allowFreeform: true,
      });
      if (typed.status !== "answered" || !typed.text) return { decided: false, reason: "No amount was given." };
      amount = parseAmount(typed.text);
      if (amount === null) return { decided: false, reason: `"${typed.text}" isn't an amount. Nothing was decided.` };
      reason = `Another amount typed by the approver: ${typed.text}`;
      // The person who typed the amount must be the same person who chose "another amount".
      if (typed.responder?.id !== answer.responder?.id) {
        return { decided: false, reason: "The amount was typed by a different person from the one who chose the option. Nothing was decided." };
      }
    }
    return await recordDecision({
      claimId,
      lineId: prep.lineId,
      choice: answer.optionId as "full" | "cap" | "other" | "reject",
      amount: amount!,
      reason,
      responder: answer.responder ?? null,
      callId: ctx.callId,
    });
  },
});

function parseAmount(text: string): number | null {
  const m = text.replace(/[₹,\s]|rs\.?|inr/gi, "").match(/^\d+(\.\d{1,2})?$/);
  return m ? Number(m[0]) : null;
}

async function prepareException(claimId: string, lineId: string | null) {
  "use step";
  const claim = getStore().getClaim(claimId);
  if (!claim) return { ok: false as const, reason: `No claim ${claimId}.` };
  if (claim.status !== "submitted") return { ok: false as const, reason: `Claim ${claimId} is ${claim.status}.` };
  const pending = exceptionLines(claim).filter((x) => !x.decided && (lineId === null || x.lineId === lineId));
  const ex = pending[0];
  if (!ex) return { ok: false as const, reason: `Claim ${claimId} has no open exception${lineId ? ` on ${lineId}` : ""}.` };
  const line = claim.lines.find((l) => l.id === ex.lineId)!;
  const who = personById(claim.employeeId)?.name ?? claim.employeeId;
  const reasonText = line.exceptionReason ?? line.employeeNote;
  return {
    ok: true as const,
    lineId: ex.lineId,
    full: ex.options.full,
    cap: ex.options.cap,
    fullLabel: `Approve ${formatInr(ex.options.full)}`,
    fullLabelAmount: formatInr(ex.options.full),
    capLabel: `Approve ${formatInr(ex.options.cap)} (cap)`,
    title: `Exception · ${who} · ${line.description}`,
    prompt: `${who} claimed ${formatInr(ex.options.full)}; the policy cap is ${formatInr(ex.options.cap)}.${reasonText ? ` Reason given: "${reasonText}".` : ""} Only ${ex.decidedBy === "finance_head" ? "the finance head" : `${who}'s manager`} can decide. The decision is yours.`,
  };
}

async function recordDecision(args: {
  claimId: string;
  lineId: string;
  choice: "full" | "cap" | "other" | "reject";
  amount: number;
  reason?: string;
  responder: { id: string; type?: string } | null;
  callId: string;
}) {
  "use step";
  const claim = getStore().getClaim(args.claimId);
  try {
    const decider = assertHumanDecision({
      responder: args.responder ? { principalId: args.responder.id, principalType: args.responder.type } : null,
      action: "decide_exception",
      claims: claim ? [claim] : [],
      callId: args.callId,
    });
    const result = decideException(decider, args.responder!.id, {
      claimId: args.claimId,
      lineId: args.lineId,
      choice: args.choice,
      amount: args.amount,
      reason: args.reason,
      callId: args.callId,
    });
    return { decided: true, decidedBy: decider.name, ...result };
  } catch (error) {
    // A refusal is an answer, not a failure to retry: nothing was decided.
    if (error instanceof GuardError || error instanceof DecisionError) return { decided: false, reason: error.message };
    throw error;
  }
}
