// Privacy (no medicine name reaches a manager or Slack payload), the case file
// for Rakesh's wedding-season hotel, and the manager's exception decision.
import { describe, expect, it } from "vitest";
import { addLineItem, submitClaim } from "../agent/lib/claims";
import { decideException } from "../agent/lib/decisions";
import { assertHumanDecision, GuardError } from "../agent/lib/guard";
import { resolvePerson } from "../agent/lib/identity";
import { caseFile, exceptionLines, queue, signoffSummary } from "../agent/lib/views";
import { devPrincipal, freshStore, person, readings, registerFixture } from "./helpers";

const medicineNames = readings.pharmacy!.reading.lineItems.map((l) => l.description);
const brandNames = medicineNames.map((d) => d.split(" ")[0]!);

describe("privacy redaction", () => {
  it("no medicine name from Neeraj's pharmacy bill reaches any manager or Slack payload", () => {
    const store = freshStore();
    const neeraj = person("neeraj");
    const r = addLineItem(neeraj, { category: "Samples", imageId: registerFixture(store, "pharmacy") });
    // Even if he submits it anyway, the details stay hidden.
    submitClaim(neeraj, r.claim.claimId, { submitAnyway: true, note: "Not sure about this one" });
    const payloads = [
      queue(person("harpreet")),
      queue(person("gurpreet")),
      caseFile(person("harpreet"), r.claim.claimId),
      caseFile(person("gurpreet"), r.claim.claimId),
      signoffSummary(person("gurpreet")),
      signoffSummary(person("harpreet"), r.claim.claimId),
    ].map((p) => JSON.stringify(p));
    for (const json of payloads) {
      for (const name of [...medicineNames, ...brandNames, "City Care Chemists"]) expect(json).not.toContain(name);
      expect(json).toContain("details hidden");
    }
    // The amount still shows.
    expect(payloads[2]).toContain("2150");
  });

  it("the employee's own view still shows their line (it's their receipt)", () => {
    const store = freshStore();
    const r = addLineItem(person("neeraj"), { category: "Samples", imageId: registerFixture(store, "pharmacy") });
    expect(r.line.flags[0]!.code).toBe("PERSONAL_PURCHASE");
    // The flag itself names no medicine.
    expect(JSON.stringify(r.line.flags)).not.toMatch(new RegExp(brandNames.join("|")));
  });

  it("managers only see their own team; employees see no queue", () => {
    freshStore();
    expect(() => queue(person("rakesh"))).toThrow();
  });
});

describe("Rakesh's wedding-season hotel", () => {
  function setup() {
    const store = freshStore();
    const rakesh = person("rakesh");
    const r = addLineItem(rakesh, { category: "Hotel", imageId: registerFixture(store, "hotel-amritsar"), exceptionReason: "only room available, wedding season" });
    const s = submitClaim(rakesh, r.claim.claimId);
    expect(s).toMatchObject({ submitted: true, lane: "needs_judgement" });
    return { store, claimId: r.claim.claimId, lineId: r.line.lineId };
  }

  it("the case file has the headline, the numbers from the tools, the evidence and 'The decision is yours.'", () => {
    const { claimId } = setup();
    const cf = caseFile(person("gurpreet"), claimId);
    expect(cf.headline).toBe("Needs judgement · Rakesh Yadav · Hotel, Amritsar");
    expect(cf.claim.claimableTotal).toBe(9600);
    expect(cf.calculations[0]!.numbers).toMatchObject({ limitPerNight: 3500, claimedTotal: 9600, capTotal: 7000, overTotal: 2600, overPerNight: 1300 });
    expect(cf.options[0]!.options.map((o) => o.label)).toEqual(["Approve ₹9,600", "Approve ₹7,000 (cap)", "Approve another amount"]);
    expect(cf.evidence[0]!.receipt).toBe("clear receipt");
    expect(cf.evidence[0]!.employeeNote).toBe("only room available, wedding season");
    expect(cf.evidence[0]!.pastSameCity!.map((p) => p.claimId).sort()).toEqual(["CLM-0402", "CLM-0912"]);
    expect(cf.recommendation).toMatch(/fair exception/);
    expect(cf.recommendation).toMatch(/The decision is yours\.$/);
  });

  it("the queue puts it in the Needs judgement lane with its total", () => {
    setup();
    const q = queue(person("harpreet"));
    expect(q.lanes.needsJudgement.count).toBe(1);
    expect(q.lanes.needsJudgement.total).toBe(9600);
  });

  it("only his manager can decide; the cap choice approves ₹7,000", () => {
    const { store, claimId, lineId } = setup();
    const claim = store.getClaim(claimId)!;
    expect(exceptionLines(claim)[0]).toMatchObject({ options: { full: 9600, cap: 7000 }, decidedBy: "manager" });
    expect(() => assertHumanDecision({ responder: devPrincipal("rakesh"), action: "decide_exception", claims: [claim], callId: "c" })).toThrow(GuardError);
    expect(() => assertHumanDecision({ responder: devPrincipal("harpreet"), action: "decide_exception", claims: [claim], callId: "c" })).toThrow(/manager decides/);
    const gurpreet = assertHumanDecision({ responder: devPrincipal("gurpreet"), action: "decide_exception", claims: [claim], callId: "c" });
    const out = decideException(gurpreet, "dev:gurpreet", { claimId, lineId, choice: "cap", amount: 7000, callId: "c" });
    expect(out).toMatchObject({ status: "partially_approved", approvedAmount: 7000 });
    expect(() => decideException(gurpreet, "dev:gurpreet", { claimId, lineId, choice: "full", amount: 9600, callId: "c2" })).toThrow();
  });

  it("'another amount' above the claim is refused", () => {
    const { claimId, lineId } = setup();
    expect(() => decideException(person("gurpreet"), "dev:gurpreet", { claimId, lineId, choice: "other", amount: 12000, callId: "c" })).toThrow(/between/);
  });
});

describe("identity", () => {
  it("dev identities only work when the dev switch is on", () => {
    expect(resolvePerson(devPrincipal("rakesh"))?.name).toBe("Rakesh Yadav");
    const before = process.env.HISAAB_TEST_DEV_IDENTITY;
    process.env.HISAAB_TEST_DEV_IDENTITY = "0";
    try {
      expect(resolvePerson(devPrincipal("rakesh"))).toBeUndefined();
    } finally {
      process.env.HISAAB_TEST_DEV_IDENTITY = before;
    }
  });

  it("maps Telegram and Slack principals to HR records", () => {
    expect(resolvePerson({ principalId: "telegram:TG_SIMRAN_PLACEHOLDER", principalType: "user" })?.id).toBe("simran");
    expect(resolvePerson({ principalId: "slack:T0001:U_HARPREET_PLACEHOLDER", principalType: "user" })?.id).toBe("harpreet");
    expect(resolvePerson({ principalId: "slack:T0001:bot:U_HARPREET_PLACEHOLDER", principalType: "service" })).toBeUndefined();
    expect(resolvePerson({ principalId: "local-dev", principalType: "user" })).toBeUndefined();
  });
});
