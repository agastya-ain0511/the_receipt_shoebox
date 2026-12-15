// What happens after a person decides. These functions never run on their
// own: decision tools call assertHumanDecision() first and pass the person it
// returns as `decider`.
import { round2 } from "./calc";
import { lineClaimable } from "./checks";
import { exceptionLines } from "./views";
import { getStore } from "./store";
import type { Claim, DecisionRecord, Person } from "./types";

export class DecisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecisionError";
  }
}

function record(claim: Claim, decider: Person, principalId: string, d: Omit<DecisionRecord, "id" | "decidedBy" | "at" | "claimId">): DecisionRecord {
  const store = getStore();
  const rec: DecisionRecord = {
    id: store.nextId("D"),
    claimId: claim.id,
    decidedBy: { personId: decider.id, name: decider.name, role: decider.role, principalId },
    at: new Date().toISOString(),
    ...d,
  };
  claim.decisions.push(rec);
  store.appendAudit({
    type: "decision.recorded",
    actor: decider.id,
    claimId: claim.id,
    lineId: rec.lineId,
    details: { action: rec.action, amount: rec.amount, reason: rec.reason, callId: rec.callId, via: rec.via, decidedBy: rec.decidedBy },
  });
  return rec;
}

function claimable(claim: Claim): number {
  return round2(claim.lines.filter((l) => !l.removed).reduce((s, l) => s + lineClaimable(l), 0));
}

function mustBeSubmitted(claim: Claim | undefined, id: string): Claim {
  if (!claim) throw new DecisionError(`No claim ${id}.`);
  if (claim.status !== "submitted") throw new DecisionError(`Claim ${id} is ${claim.status}, not waiting for a decision.`);
  return claim;
}

export function approveClaim(decider: Person, principalId: string, claimId: string, callId: string) {
  const store = getStore();
  const claim = mustBeSubmitted(store.getClaim(claimId), claimId);
  if (exceptionLines(claim).some((x) => !x.decided)) {
    throw new DecisionError(`Claim ${claimId} has an exception over a limit. Decide it with the exception options first.`);
  }
  const amount = claimable(claim);
  claim.status = "approved";
  claim.approvedAmount = amount;
  const rec = record(claim, decider, principalId, { action: "approve", amount, callId, via: "approval" });
  store.saveClaim(claim);
  return { claimId, status: claim.status, approvedAmount: amount, decision: rec };
}

export function approveCleanBatch(decider: Person, principalId: string, claimIds: string[], callId: string) {
  const store = getStore();
  const approved: { claimId: string; amount: number }[] = [];
  const skipped: { claimId: string; reason: string }[] = [];
  for (const id of claimIds) {
    const claim = store.getClaim(id);
    if (!claim || claim.status !== "submitted" || claim.lane !== "clean") {
      skipped.push({ claimId: id, reason: claim ? `${claim.status}${claim.lane ? `, ${claim.lane}` : ""}` : "not found" });
      continue;
    }
    if (claim.employeeId === decider.id) {
      skipped.push({ claimId: id, reason: "own claim" });
      continue;
    }
    const amount = claimable(claim);
    claim.status = "approved";
    claim.approvedAmount = amount;
    record(claim, decider, principalId, { action: "approve", amount, callId, via: "approval" });
    store.saveClaim(claim);
    approved.push({ claimId: id, amount });
  }
  return { approved, skipped, total: round2(approved.reduce((s, a) => s + a.amount, 0)) };
}

export function rejectClaim(decider: Person, principalId: string, claimId: string, reason: string, callId: string) {
  const store = getStore();
  const claim = mustBeSubmitted(store.getClaim(claimId), claimId);
  claim.status = "rejected";
  claim.approvedAmount = 0;
  const rec = record(claim, decider, principalId, { action: "reject", reason, callId, via: "approval" });
  store.saveClaim(claim);
  return { claimId, status: claim.status, decision: rec };
}

export function markPaid(decider: Person, principalId: string, claimId: string, callId: string) {
  const store = getStore();
  const claim = store.getClaim(claimId);
  if (!claim) throw new DecisionError(`No claim ${claimId}.`);
  if (claim.status !== "approved" && claim.status !== "partially_approved") {
    throw new DecisionError(`Claim ${claimId} is ${claim.status}. Only an approved claim can be marked paid.`);
  }
  claim.status = "paid";
  claim.paidAt = new Date().toISOString();
  const rec = record(claim, decider, principalId, { action: "mark_paid", amount: claim.approvedAmount, callId, via: "approval" });
  store.saveClaim(claim);
  return { claimId, status: claim.status, amount: claim.approvedAmount, decision: rec };
}

export function decideException(
  decider: Person,
  principalId: string,
  args: { claimId: string; lineId: string; choice: "full" | "cap" | "other" | "reject"; amount: number; reason?: string; callId: string },
) {
  const store = getStore();
  const claim = mustBeSubmitted(store.getClaim(args.claimId), args.claimId);
  const ex = exceptionLines(claim).find((x) => x.lineId === args.lineId);
  if (!ex) throw new DecisionError(`Line ${args.lineId} on ${args.claimId} has no exception to decide.`);
  if (ex.decided) throw new DecisionError(`The exception on ${args.lineId} was already decided.`);
  if (!(args.amount >= 0) || args.amount > ex.options.full) {
    throw new DecisionError(`The amount must be between ₹0 and the claimed ₹${ex.options.full}.`);
  }
  const action = args.choice === "reject" ? "reject" : args.amount >= ex.options.full ? "approve" : "approve_partial";
  const rec = record(claim, decider, principalId, {
    action,
    amount: round2(args.amount),
    reason: args.reason ?? `Exception decided: ${args.choice}`,
    lineId: args.lineId,
    callId: args.callId,
    via: "question",
  });

  // When every exception on the claim is decided, settle the claim.
  const pending = exceptionLines(claim).filter((x) => !x.decided);
  if (pending.length === 0) {
    const exIds = new Set(exceptionLines(claim).map((x) => x.lineId));
    const others = claim.lines.filter((l) => !l.removed && !exIds.has(l.id)).reduce((s, l) => s + lineClaimable(l), 0);
    const decidedAmounts = claim.decisions.filter((d) => d.lineId && exIds.has(d.lineId)).reduce((s, d) => s + (d.amount ?? 0), 0);
    const approvedAmount = round2(others + decidedAmounts);
    const full = claimable(claim);
    claim.approvedAmount = approvedAmount;
    claim.status = approvedAmount <= 0 ? "rejected" : approvedAmount >= full ? "approved" : "partially_approved";
  }
  store.saveClaim(claim);
  return { claimId: claim.id, lineId: args.lineId, status: claim.status, approvedAmount: claim.approvedAmount, decision: rec };
}
