// The human-decision guard. Rule: no path, from either channel, can approve,
// reject or pay without a recorded human decision.
//
// eve hooks observe events after they happen and can't deny a tool call, so
// the rule is enforced in three layers (see docs/eve-notes.md):
//   1. Request policy: callers who aren't finance or a manager are denied, so
//      an employee can't even ask for a decision. The call never starts.
//   2. Approval: every decision needs a person's click (eve approval for
//      defineTool decisions; a ctx.ask button for decide_exception), and the
//      response policy rejects clicks from people who aren't eligible.
//   3. assertHumanDecision() is the first line of every decision's execute.
//      It throws unless the decider is an eligible person who isn't the claimant.
// hooks/human-decision-guard.ts is the alarm: it audits every decision call
// and raises a guard alert if one completes without a matching record.
import type { ApprovalContext, ApprovalResponseContext, ApprovalResponseDecision, ApprovalStatus } from "eve/tools/approval";
import { personById } from "./hr";
import { resolvePerson, type PrincipalLike } from "./identity";
import { policy } from "./policy";
import { getStore } from "./store";
import type { Claim, Person } from "./types";

export const DECISION_TOOLS = ["approve_claim", "approve_clean_batch", "reject_claim", "mark_paid", "decide_exception"] as const;
export type DecisionAction = (typeof DECISION_TOOLS)[number];

export const isDecisionTool = (name: string): name is DecisionAction => (DECISION_TOOLS as readonly string[]).includes(name);

export class GuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuardError";
  }
}

/** The largest overage among a claim's exception flags, for routing to the finance head. */
export function largestOverage(claim: Claim): number {
  let max = 0;
  for (const l of claim.lines) {
    if (l.removed) continue;
    for (const f of l.flags) {
      const over = (f.data as { overTotal?: number } | undefined)?.overTotal;
      if (typeof over === "number" && over > max) max = over;
      const d = f.data as { claimableTotal?: number; capTotal?: number } | undefined;
      if (f.code.startsWith("PER_HEAD_OVER_LIMIT") && d?.claimableTotal !== undefined && d.capTotal !== undefined) {
        max = Math.max(max, d.claimableTotal - d.capTotal);
      }
    }
  }
  return max;
}

/** Can this person make this decision on this claim? */
export function eligibility(person: Person | undefined, action: DecisionAction, claim?: Claim): { ok: true } | { ok: false; reason: string } {
  if (!person) return { ok: false, reason: "The person deciding isn't in the HR records." };
  if (claim && claim.employeeId === person.id) return { ok: false, reason: "Nobody can decide on their own claim." };
  const claimant = claim ? personById(claim.employeeId) : undefined;
  const isTheirManager = !!claimant && claimant.managerId === person.id && person.role === "manager";
  switch (action) {
    case "approve_clean_batch":
    case "mark_paid":
      return person.role === "finance" ? { ok: true } : { ok: false, reason: "Only finance can do this." };
    case "approve_claim":
    case "reject_claim":
      return person.role === "finance" || isTheirManager || (!claim && person.role === "manager")
        ? { ok: true }
        : { ok: false, reason: "Only finance or the claimant's manager can do this." };
    case "decide_exception": {
      if (!claim) return person.role === "manager" || person.role === "finance" ? { ok: true } : { ok: false, reason: "Only a manager or finance can decide exceptions." };
      const overage = largestOverage(claim);
      if (overage > policy.exceptions.financeHeadOverageAbove) {
        return person.role === "finance" && person.financeHead
          ? { ok: true }
          : { ok: false, reason: `Overages above ₹${policy.exceptions.financeHeadOverageAbove} go to the finance head.` };
      }
      return isTheirManager ? { ok: true } : { ok: false, reason: "The claimant's manager decides this exception." };
    }
  }
}

function claimsFor(action: DecisionAction, input: Record<string, unknown> | undefined): Claim[] {
  const store = getStore();
  const ids: string[] = [];
  if (input && typeof input.claimId === "string") ids.push(input.claimId);
  if (input && Array.isArray(input.claimIds)) ids.push(...input.claimIds.filter((x): x is string => typeof x === "string"));
  void action;
  return ids.map((id) => store.getClaim(id)).filter((c): c is Claim => !!c);
}

/**
 * Throws unless `responder` is a person who may make this decision on every
 * claim involved and isn't the claimant. Call it as the first line of every
 * decision tool's execute. Returns the decider.
 */
export function assertHumanDecision(args: {
  responder: PrincipalLike | null | undefined;
  action: DecisionAction;
  claims: Claim[];
  callId: string;
}): Person {
  const store = getStore();
  const refuse = (reason: string): never => {
    store.appendAudit({
      type: "decision.refused",
      actor: args.responder?.principalId ?? "nobody",
      claimId: args.claims[0]?.id,
      details: { action: args.action, reason, callId: args.callId, claimIds: args.claims.map((c) => c.id) },
    });
    throw new GuardError(`No decision recorded: ${reason}`);
  };
  if (!args.responder) return refuse("there is no human decision for this call (no approval responder).");
  const person = resolvePerson(args.responder);
  if (!person) return refuse("the approver isn't a known person in the HR records.");
  if (args.claims.length === 0 && args.action !== "approve_clean_batch") return refuse("no claim was named.");
  for (const claim of args.claims) {
    const e = eligibility(person, args.action, claim);
    if (!e.ok) return refuse(`${person.name}: ${e.reason}`);
  }
  if (args.claims.length === 0) {
    const e = eligibility(person, args.action);
    if (!e.ok) return refuse(`${person.name}: ${e.reason}`);
  }
  return person;
}

/** Approval request policy shared by every decision tool: employees are denied outright. */
export function decisionRequestPolicy(action: DecisionAction, whenAllowed: ApprovalStatus = "user-approval") {
  return (ctx: ApprovalContext): ApprovalStatus => {
    const caller = resolvePerson(ctx.session.auth.current as PrincipalLike | null);
    if (!caller) return { type: "denied", reason: "Decisions can only be requested by finance or a manager known to Hisaab." };
    if (caller.role === "employee") {
      return { type: "denied", reason: "Employees can't approve, reject or pay claims. Only finance or a manager can, by pressing the button themselves." };
    }
    const claims = claimsFor(action, ctx.toolInput as Record<string, unknown> | undefined);
    if (claims.some((c) => c.employeeId === caller.id)) {
      return { type: "denied", reason: "Nobody can request a decision on their own claim." };
    }
    return whenAllowed;
  };
}

/** Approval response policy: only an eligible person (never the claimant) can approve; requester or any eligible person can deny. */
export function decisionResponsePolicy(action: DecisionAction) {
  return (ctx: ApprovalResponseContext): ApprovalResponseDecision => {
    const responder = resolvePerson(ctx.response.principal as PrincipalLike);
    if (!responder) return { status: "rejected", reason: "This account isn't in the HR records." };
    const claims = claimsFor(action, ctx.request.toolInput as Record<string, unknown> | undefined);
    if (ctx.response.decision === "deny") {
      return responder.role === "employee" ? { status: "rejected", reason: "Only finance or a manager can answer this." } : { status: "allowed" };
    }
    for (const claim of claims) {
      const e = eligibility(responder, action, claim);
      if (!e.ok) return { status: "rejected", reason: e.reason };
    }
    if (claims.length === 0) {
      const e = eligibility(responder, action);
      if (!e.ok) return { status: "rejected", reason: e.reason };
    }
    return { status: "allowed" };
  };
}

/** Agent-wide policy (agent.ts): adds the employee denial to any decision tool, even if a tool forgot it. */
export function agentDecisionGate(ctx: ApprovalContext): ApprovalStatus {
  if (!isDecisionTool(ctx.toolName)) return undefined;
  const status = decisionRequestPolicy(ctx.toolName)(ctx);
  return typeof status === "object" && status !== null && status.type === "denied" ? status : undefined;
}
