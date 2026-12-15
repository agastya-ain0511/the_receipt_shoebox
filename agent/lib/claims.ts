// Claim operations for employees. Every function takes the caller (already
// resolved from the eve principal) and only ever touches that caller's claims.
import { round2 } from "./calc";
import { alcoholParts, blockingFlags, checkLine, effectiveAmount, effectiveCategory, judgementFlags, lineClaimable, looksLikePersonalPurchase } from "./checks";
import { personById } from "./hr";
import { getStore } from "./store";
import type { Claim, Flag, Lane, LineItem, NoReceiptTrip, Person } from "./types";

export class ClaimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaimError";
  }
}

/** YYYY-MM in India time. */
export function currentPeriod(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).formatToParts(now);
  return `${parts.find((p) => p.type === "year")!.value}-${parts.find((p) => p.type === "month")!.value}`;
}

function audit(type: Parameters<ReturnType<typeof getStore>["appendAudit"]>[0]["type"], actor: Person | string, details: Record<string, unknown>, claimId?: string, lineId?: string) {
  getStore().appendAudit({ type, actor: typeof actor === "string" ? actor : actor.id, details, claimId, lineId });
}

function ownClaim(employee: Person, claimId: string): Claim {
  const claim = getStore().getClaim(claimId);
  if (!claim || claim.employeeId !== employee.id) throw new ClaimError(`No claim ${claimId} for ${employee.name}.`);
  return claim;
}

function ownLine(employee: Person, lineId: string): { claim: Claim; line: LineItem } {
  for (const claim of getStore().listClaims({ employeeId: employee.id })) {
    const line = claim.lines.find((l) => l.id === lineId);
    if (line) return { claim, line };
  }
  throw new ClaimError(`No line ${lineId} in ${employee.name}'s claims.`);
}

function requireDraft(claim: Claim): void {
  if (claim.status !== "draft") {
    throw new ClaimError(`Claim ${claim.id} is ${claim.status.replace("_", " ")}, so it can't be changed here. Finance can send it back if something needs fixing.`);
  }
}

export function openDraft(employee: Person, opts: { claimId?: string; newClaim?: boolean; period?: string } = {}): Claim {
  const store = getStore();
  if (opts.claimId) {
    const claim = ownClaim(employee, opts.claimId);
    requireDraft(claim);
    return claim;
  }
  const period = opts.period ?? currentPeriod();
  if (!opts.newClaim) {
    const existing = store
      .listClaims({ employeeId: employee.id, status: ["draft"], period })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (existing) return existing;
  }
  const claim: Claim = {
    id: store.nextId("CLM"),
    employeeId: employee.id,
    period,
    status: "draft",
    lines: [],
    createdAt: new Date().toISOString(),
    decisions: [],
  };
  store.saveClaim(claim);
  return claim;
}

/** Re-runs every check on every line of a claim and saves the flags. */
export function recheck(claim: Claim): Claim {
  const store = getStore();
  const employee = personById(claim.employeeId);
  if (!employee) throw new ClaimError(`Unknown employee on claim ${claim.id}.`);
  const others = store.listClaims().filter((c) => c.id !== claim.id);
  // Check lines one by one against the claim as it stands.
  for (const line of claim.lines) {
    const res = checkLine(line, { claim, employee, allClaims: [...others, claim] });
    line.flags = res.flags;
    line.checksRun = res.checksRun;
  }
  store.saveClaim(claim);
  const raised = claim.lines.flatMap((l) => l.flags.filter((f) => f.severity !== "info").map((f) => ({ lineId: l.id, code: f.code, severity: f.severity })));
  audit("checks.run", "hisaab", { lines: claim.lines.length, raised }, claim.id);
  return claim;
}

export interface LineView {
  lineId: string;
  category: string;
  description: string;
  claimed: number | null;
  claimable: number;
  excluded: { label: string; amount: number }[];
  removed?: boolean;
  receipt: boolean;
  flags: Flag[];
}

export function lineView(line: LineItem): LineView {
  return {
    lineId: line.id,
    category: effectiveCategory(line) ?? String(line.category),
    description: line.description,
    claimed: effectiveAmount(line) ?? line.claimedAmount,
    claimable: lineClaimable(line),
    excluded: line.excluded.map((e) => ({ label: e.label, amount: e.amount })),
    ...(line.removed ? { removed: true } : {}),
    receipt: !!line.receipt,
    flags: line.flags,
  };
}

export function claimView(claim: Claim) {
  const lines = claim.lines.filter((l) => !l.removed);
  return {
    claimId: claim.id,
    period: claim.period,
    status: claim.status,
    lane: claim.lane,
    lines: lines.map(lineView),
    removedLines: claim.lines.filter((l) => l.removed).map((l) => ({ lineId: l.id, description: l.description, reason: l.removedReason })),
    claimableTotal: round2(lines.reduce((s, l) => s + lineClaimable(l), 0)),
    toFix: blockingFlags(lines).length,
    forJudgement: judgementFlags(lines).length,
  };
}

export interface LineInput {
  category: string;
  description?: string;
  claimedAmount?: number | null;
  date?: string;
  vendor?: string;
  city?: string;
  nights?: number;
  ratePerNight?: number;
  headcount?: number;
  clientName?: string;
  clientOrg?: string;
  samplesFor?: string;
  employeeNote?: string;
  exceptionReason?: string;
  imageId?: string;
  proof?: LineItem["proof"];
}

function attachReceipt(line: LineItem, imageId: string): void {
  const receipt = getStore().getReceipt(imageId);
  if (!receipt) throw new ClaimError(`No receipt image ${imageId}. Read it with read_receipt first.`);
  line.receipt = structuredClone(receipt);
  line.proof = line.proof ?? "receipt";
  const total = receipt.reading?.total;
  if ((line.claimedAmount === null || line.claimedAmount === undefined) && total && total.value !== null) line.claimedAmount = total.value;
  // Alcohol is never reimbursed: split it out automatically.
  for (const part of alcoholParts(receipt.reading)) {
    if (!line.excluded.some((e) => e.label === part.label)) {
      line.excluded.push({ label: part.label, amount: part.amount, reason: "Alcohol isn't reimbursed." });
    }
  }
  if (looksLikePersonalPurchase(line)) line.personalPurchase = true;
}

export function addLineItem(employee: Person, input: LineInput & { claimId?: string; newClaim?: boolean }) {
  const store = getStore();
  const claim = openDraft(employee, { claimId: input.claimId, newClaim: input.newClaim });
  const line: LineItem = {
    id: store.nextId("L"),
    category: input.category,
    description: input.description ?? input.category,
    claimedAmount: input.claimedAmount ?? null,
    date: input.date,
    vendor: input.vendor,
    city: input.city,
    nights: input.nights,
    ratePerNight: input.ratePerNight,
    headcount: input.headcount,
    clientName: input.clientName,
    clientOrg: input.clientOrg,
    samplesFor: input.samplesFor,
    employeeNote: input.employeeNote,
    exceptionReason: input.exceptionReason,
    proof: input.proof,
    excluded: [],
    flags: [],
    checksRun: [],
    fixes: [],
  };
  if (input.imageId) attachReceipt(line, input.imageId);
  claim.lines.push(line);
  store.saveClaim(claim);
  audit("line.added", employee, { category: line.category, claimedAmount: line.claimedAmount, imageId: input.imageId, personalPurchase: !!line.personalPurchase }, claim.id, line.id);
  const checked = recheck(claim);
  const saved = checked.lines.find((l) => l.id === line.id)!;
  for (const f of saved.flags.filter((x) => x.severity !== "info")) audit("flag.raised", "hisaab", { code: f.code, severity: f.severity }, claim.id, line.id);
  return { claim: claimView(checked), line: lineView(saved) };
}

export type LinePatch = Partial<Omit<LineInput, "imageId">> & {
  amountConfirmedByEmployee?: boolean;
  dateConfirmedByEmployee?: boolean;
  confirmedNotDuplicate?: boolean;
  imageId?: string;
};

const PATCHABLE: (keyof LinePatch)[] = [
  "category",
  "description",
  "claimedAmount",
  "date",
  "vendor",
  "city",
  "nights",
  "ratePerNight",
  "headcount",
  "clientName",
  "clientOrg",
  "samplesFor",
  "employeeNote",
  "exceptionReason",
  "proof",
  "amountConfirmedByEmployee",
  "dateConfirmedByEmployee",
  "confirmedNotDuplicate",
];

export function updateLineItem(employee: Person, lineId: string, patch: LinePatch) {
  const store = getStore();
  const { claim, line } = ownLine(employee, lineId);
  requireDraft(claim);
  if (line.removed) throw new ClaimError(`Line ${lineId} was removed.`);
  const at = new Date().toISOString();
  for (const key of PATCHABLE) {
    if (patch[key] === undefined) continue;
    const before = (line as unknown as Record<string, unknown>)[key];
    if (before === patch[key]) continue;
    (line as unknown as Record<string, unknown>)[key] = patch[key];
    line.fixes.push({ at, field: key, from: before ?? null, to: patch[key] });
  }
  if (patch.imageId) {
    const before = line.receipt?.imageId ?? null;
    attachReceipt(line, patch.imageId);
    line.fixes.push({ at, field: "receipt", from: before, to: patch.imageId });
  }
  store.saveClaim(claim);
  audit("line.updated", employee, { changes: Object.keys(patch) }, claim.id, line.id);
  const checked = recheck(claim);
  return { claim: claimView(checked), line: lineView(checked.lines.find((l) => l.id === lineId)!) };
}

export function removeLineItem(employee: Person, lineId: string, reason: string) {
  const store = getStore();
  const { claim, line } = ownLine(employee, lineId);
  requireDraft(claim);
  line.removed = true;
  line.removedReason = reason;
  line.fixes.push({ at: new Date().toISOString(), field: "removed", from: false, to: true, note: reason });
  store.saveClaim(claim);
  audit("line.removed", employee, { reason }, claim.id, line.id);
  return { claim: claimView(recheck(claim)) };
}

export function recordNoReceiptTrips(
  employee: Person,
  input: { claimId?: string; lineId?: string; trips: Omit<NoReceiptTrip, "id">[]; employeeNote?: string },
) {
  const store = getStore();
  let claim: Claim;
  let line: LineItem;
  if (input.lineId) {
    ({ claim, line } = ownLine(employee, input.lineId));
    requireDraft(claim);
  } else {
    claim = openDraft(employee, { claimId: input.claimId });
    line = {
      id: store.nextId("L"),
      category: "Travel – Local conveyance",
      description: "Local conveyance without receipts",
      claimedAmount: null,
      employeeNote: input.employeeNote,
      proof: "declaration",
      trips: [],
      excluded: [],
      flags: [],
      checksRun: [],
      fixes: [],
    };
    claim.lines.push(line);
  }
  line.trips = [...(line.trips ?? []), ...input.trips.map((t) => ({ ...t, id: store.nextId("T") }))];
  line.claimedAmount = round2(line.trips.reduce((s, t) => s + t.amount, 0));
  store.saveClaim(claim);
  audit("trip.recorded", employee, { trips: input.trips.length, total: line.claimedAmount }, claim.id, line.id);
  const checked = recheck(claim);
  return { claim: claimView(checked), line: lineView(checked.lines.find((l) => l.id === line.id)!) };
}

export function submitClaim(employee: Person, claimId: string, opts: { submitAnyway?: boolean; note?: string } = {}) {
  const store = getStore();
  const claim = recheck(ownClaim(employee, claimId));
  requireDraft(claim);
  const live = claim.lines.filter((l) => !l.removed);
  if (live.length === 0) throw new ClaimError(`Claim ${claim.id} has no lines to submit.`);
  const toFix = blockingFlags(live);
  if (toFix.length > 0 && !opts.submitAnyway) {
    return {
      submitted: false as const,
      reason: "Some lines still need a fix. Sort them out first, or submit anyway with a note and a person will look at them.",
      toFix: toFix.map((t) => ({ lineId: t.lineId, code: t.flag.code, whatsWrong: t.flag.whatsWrong, howToFix: t.flag.howToFix })),
      claim: claimView(claim),
    };
  }
  const lane: Lane = toFix.length > 0 || judgementFlags(live).length > 0 ? "needs_judgement" : "clean";
  claim.status = "submitted";
  claim.lane = lane;
  claim.submittedAt = new Date().toISOString();
  if (opts.note) claim.submitNote = opts.note;
  store.saveClaim(claim);
  audit("claim.submitted", employee, { lane, unresolvedFixes: toFix.map((t) => t.flag.code), note: opts.note }, claim.id);
  return { submitted: true as const, lane, waitingOn: waitingOn(claim), claim: claimView(claim) };
}

export function waitingOn(claim: Claim): string {
  const employee = personById(claim.employeeId);
  const manager = employee?.managerId ? personById(employee.managerId) : undefined;
  switch (claim.status) {
    case "draft":
      return "you: it hasn't been submitted yet";
    case "submitted":
      return claim.lane === "clean"
        ? "finance (Harpreet) to approve it with the other clean claims"
        : `a person's decision: ${manager ? `${manager.name} (manager)` : "the manager"} or finance`;
    case "approved":
    case "partially_approved":
      return "finance, to pay it";
    case "rejected":
      return "nobody: it was not approved";
    case "paid":
      return "nobody: it has been paid";
  }
}

export function claimStatus(employee: Person, claimId?: string) {
  const claims = claimId ? [ownClaim(employee, claimId)] : getStore().listClaims({ employeeId: employee.id });
  return claims
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6)
    .map((c) => ({
      claimId: c.id,
      period: c.period,
      status: c.status,
      lane: c.lane,
      waitingOn: waitingOn(c),
      claimableTotal: claimView(c).claimableTotal,
      approvedAmount: c.approvedAmount,
      lines: c.lines.filter((l) => !l.removed).length,
      toFix: blockingFlags(c.lines).length,
    }));
}
