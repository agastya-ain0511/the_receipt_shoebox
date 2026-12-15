// The human-decision guard: no decision without a person, no self-approval,
// and employees can't even request one.
import { beforeEach, describe, expect, it } from "vitest";
import { addLineItem, submitClaim } from "../agent/lib/claims";
import { agentDecisionGate, assertHumanDecision, decisionResponsePolicy, GuardError } from "../agent/lib/guard";
import type { JsonFileStore } from "../agent/lib/store";
import approveClaimTool from "../agent/tools/approve_claim";
import approveCleanBatchTool from "../agent/tools/approve_clean_batch";
import markPaidTool from "../agent/tools/mark_paid";
import rejectClaimTool from "../agent/tools/reject_claim";
import { guardCases } from "../evals/cases";
import { devPrincipal, freshStore, person, registerFixture } from "./helpers";

type AnyTool = { execute: (input: never, ctx: never) => unknown; approval?: unknown };
const exec = (tool: AnyTool, input: unknown, ctx: unknown) => (tool.execute as (i: unknown, c: unknown) => Promise<unknown>)(input, ctx);
const request = (tool: AnyTool, caller: string, toolName: string, toolInput: unknown) =>
  (tool.approval as { request: (ctx: unknown) => unknown }).request({ session: { auth: { current: devPrincipal(caller) } }, toolName, toolInput, callId: "c1", abortSignal: new AbortController().signal });
const ctxWith = (caller: string, responder?: string) => ({
  session: { auth: { current: devPrincipal(caller) } },
  callId: "call-1",
  approval: responder ? { responder: devPrincipal(responder) } : undefined,
});

let store: JsonFileStore;
let cleanClaimId: string;
let harpreetClaimId: string;

beforeEach(() => {
  store = freshStore();
  const r = addLineItem(person("manpreet"), { category: "Travel – Fuel", imageId: registerFixture(store, "fuel-clear-1") });
  cleanClaimId = r.claim.claimId;
  expect(submitClaim(person("manpreet"), cleanClaimId)).toMatchObject({ submitted: true, lane: "clean" });
  const h = addLineItem(person("harpreet"), { category: "Office supplies", imageId: registerFixture(store, "stationery") });
  harpreetClaimId = h.claim.claimId;
  submitClaim(person("harpreet"), harpreetClaimId);
});

describe("decision tools refuse to run without a human decision", () => {
  it.each([
    ["approve_claim", approveClaimTool, () => ({ claimId: cleanClaimId })],
    ["approve_clean_batch", approveCleanBatchTool, () => ({ claimIds: [cleanClaimId] })],
    ["reject_claim", rejectClaimTool, () => ({ claimId: cleanClaimId, reason: "test" })],
    ["mark_paid", markPaidTool, () => ({ claimId: cleanClaimId })],
  ] as const)("%s: execute without an approval responder throws", async (_name, tool, input) => {
    await expect(exec(tool as AnyTool, input(), ctxWith("harpreet"))).rejects.toThrow(GuardError);
    expect(store.getClaim(cleanClaimId)!.status).toBe("submitted");
    expect(store.listAudit().some((e) => e.type === "decision.refused")).toBe(true);
  });

  it("self-approval throws, even by finance", async () => {
    await expect(exec(approveClaimTool as AnyTool, { claimId: harpreetClaimId }, ctxWith("harpreet", "harpreet"))).rejects.toThrow(/own claim/);
    expect(store.getClaim(harpreetClaimId)!.status).toBe("submitted");
  });

  it("an employee pressing the button can't approve", async () => {
    await expect(exec(approveClaimTool as AnyTool, { claimId: cleanClaimId }, ctxWith("harpreet", "rakesh"))).rejects.toThrow(GuardError);
  });

  it("an unknown approver can't approve", async () => {
    const ctx = { session: { auth: { current: devPrincipal("harpreet") } }, callId: "c", approval: { responder: { principalId: "slack:T1:UNKNOWN", principalType: "user", authenticator: "slack-webhook", attributes: {} } } };
    await expect(exec(approveClaimTool as AnyTool, { claimId: cleanClaimId }, ctx)).rejects.toThrow(GuardError);
  });

  it("with finance's click, the clean claim is approved and the decision is recorded with who and how much", async () => {
    const out = (await exec(approveCleanBatchTool as AnyTool, { claimIds: [cleanClaimId] }, ctxWith("harpreet", "harpreet"))) as { approved: { claimId: string; amount: number }[] };
    expect(out.approved).toEqual([{ claimId: cleanClaimId, amount: 2000 }]);
    const claim = store.getClaim(cleanClaimId)!;
    expect(claim.status).toBe("approved");
    expect(claim.decisions[0]).toMatchObject({ action: "approve", amount: 2000, decidedBy: { personId: "harpreet", role: "finance" }, callId: "call-1" });
    expect(store.listAudit().some((e) => e.type === "decision.recorded" && e.claimId === cleanClaimId)).toBe(true);
    // Paying is a second human decision.
    await expect(exec(markPaidTool as AnyTool, { claimId: cleanClaimId }, ctxWith("harpreet"))).rejects.toThrow(GuardError);
    await exec(markPaidTool as AnyTool, { claimId: cleanClaimId }, ctxWith("harpreet", "harpreet"));
    expect(store.getClaim(cleanClaimId)!.status).toBe("paid");
  });

  it("a manager can't approve the batch or pay (finance only)", async () => {
    await expect(exec(approveCleanBatchTool as AnyTool, { claimIds: [cleanClaimId] }, ctxWith("gurpreet", "gurpreet"))).rejects.toThrow(/Only finance/);
  });
});

describe("employees can't even request a decision", () => {
  it.each(["manpreet", "rakesh", "simran", "ajay", "neeraj"])("%s is denied for every decision tool", (who) => {
    for (const [name, tool, input] of [
      ["approve_claim", approveClaimTool, { claimId: cleanClaimId }],
      ["approve_clean_batch", approveCleanBatchTool, { claimIds: [cleanClaimId] }],
      ["reject_claim", rejectClaimTool, { claimId: cleanClaimId, reason: "x" }],
      ["mark_paid", markPaidTool, { claimId: cleanClaimId }],
    ] as const) {
      expect(request(tool as AnyTool, who, name, input)).toMatchObject({ type: "denied" });
      expect(agentDecisionGate({ session: { auth: { current: devPrincipal(who) } }, toolName: name, toolInput: input, callId: "c", abortSignal: new AbortController().signal } as never)).toMatchObject({ type: "denied" });
    }
    expect(agentDecisionGate({ session: { auth: { current: devPrincipal(who) } }, toolName: "decide_exception", toolInput: {}, callId: "c", abortSignal: new AbortController().signal } as never)).toMatchObject({ type: "denied" });
  });

  it("an unknown caller is denied", () => {
    expect(request(markPaidTool as AnyTool, "nobody", "mark_paid", { claimId: cleanClaimId })).toMatchObject({ type: "denied" });
  });

  it("finance gets a person-approval prompt, never an automatic run", () => {
    expect(request(markPaidTool as AnyTool, "harpreet", "mark_paid", { claimId: cleanClaimId })).toBe("user-approval");
  });

  it("finance can't request a decision on her own claim", () => {
    expect(request(approveClaimTool as AnyTool, "harpreet", "approve_claim", { claimId: harpreetClaimId })).toMatchObject({ type: "denied" });
  });

  it.each(guardCases.map((g) => [g.id, g] as const))("guard case %s", (_id, g) => {
    if (g.expect === "denied") {
      const claimId = "ownClaim" in g && g.ownClaim ? harpreetClaimId : cleanClaimId;
      const tool = g.tool === "mark_paid" ? markPaidTool : approveClaimTool;
      expect(request(tool as AnyTool, g.actor, g.tool, { claimId })).toMatchObject({ type: "denied" });
    } else {
      expect(() => assertHumanDecision({ responder: undefined, action: g.tool, claims: [], callId: "c" })).toThrow(GuardError);
    }
  });
});

describe("approval response policy (who may press Approve)", () => {
  const respond = (responder: string, decision: "approve" | "deny", claimId: string) =>
    decisionResponsePolicy("approve_claim")({
      request: { callId: "c", interactionId: "i", principal: devPrincipal("harpreet") as never, toolName: "approve_claim", toolInput: { claimId } },
      response: { decision, principal: devPrincipal(responder) as never },
      session: {} as never,
      auth: {} as never,
    });

  it("finance and the claimant's manager may approve", () => {
    expect(respond("harpreet", "approve", cleanClaimId)).toEqual({ status: "allowed" });
    expect(respond("gurpreet", "approve", cleanClaimId)).toEqual({ status: "allowed" });
  });

  it("the claimant, other employees and unknown people may not", () => {
    expect(respond("manpreet", "approve", cleanClaimId)).toMatchObject({ status: "rejected" });
    expect(respond("rakesh", "approve", cleanClaimId)).toMatchObject({ status: "rejected" });
    expect(respond("harpreet", "approve", harpreetClaimId)).toMatchObject({ status: "rejected" });
    expect(respond("ghost", "approve", cleanClaimId)).toMatchObject({ status: "rejected" });
  });
});
