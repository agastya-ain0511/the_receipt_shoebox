// Finance and manager views: the queue, case files and sign-off summaries.
// Everything returned here has gone through redaction.
import { formatInr, round2 } from "./calc";
import { blockingFlags, effectiveAmount, effectiveCategory, judgementFlags, lineClaimable } from "./checks";
import { personById } from "./hr";
import { HIDDEN_LABEL, redactLine, scrub, sensitiveTerms, type RedactedLine } from "./redact";
import { getStore } from "./store";
import type { AuditEntry, Claim, LineItem, Person } from "./types";

export class ViewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ViewError";
  }
}

export function canView(viewer: Person, claim: Claim): boolean {
  if (viewer.role === "finance") return true;
  if (viewer.role === "manager") return personById(claim.employeeId)?.managerId === viewer.id;
  return false;
}

function requireViewer(viewer: Person): void {
  if (viewer.role !== "finance" && viewer.role !== "manager") throw new ViewError("Only finance and managers can see this.");
}

const redactedLines = (claim: Claim): RedactedLine[] =>
  claim.lines
    .filter((l) => !l.removed)
    .map((l) => redactLine(l, { claimed: effectiveAmount(l) ?? l.claimedAmount, claimable: lineClaimable(l), category: effectiveCategory(l) ?? String(l.category) }));

const claimable = (claim: Claim) => round2(claim.lines.filter((l) => !l.removed).reduce((s, l) => s + lineClaimable(l), 0));

export interface ExceptionLine {
  lineId: string;
  code: string;
  options: { full: number; cap: number };
  decided: boolean;
  decidedBy: "manager" | "finance_head";
}

/** Lines whose over-limit exception a person has to decide, with the amounts for the three options. */
export function exceptionLines(claim: Claim): ExceptionLine[] {
  const out: ExceptionLine[] = [];
  for (const l of claim.lines) {
    if (l.removed) continue;
    for (const f of l.flags) {
      if (f.code === "HOTEL_OVER_LIMIT_EXCEPTION" || f.code === "HOTEL_OVER_LIMIT") {
        const d = f.data as { claimedTotal: number; capTotal: number; decidedBy: "manager" | "finance_head" };
        out.push({ lineId: l.id, code: f.code, options: { full: d.claimedTotal, cap: d.capTotal }, decided: claim.decisions.some((x) => x.lineId === l.id), decidedBy: d.decidedBy === "finance_head" ? "finance_head" : "manager" });
      }
      if (f.code === "PER_HEAD_OVER_LIMIT_EXCEPTION" || f.code === "PER_HEAD_OVER_LIMIT") {
        const d = f.data as { claimableTotal: number; capTotal: number };
        out.push({ lineId: l.id, code: f.code, options: { full: d.claimableTotal, cap: d.capTotal }, decided: claim.decisions.some((x) => x.lineId === l.id), decidedBy: "manager" });
      }
    }
  }
  return out;
}

function attention(claim: Claim): number {
  const j = judgementFlags(claim.lines).length;
  const fixes = blockingFlags(claim.lines).length;
  const over = exceptionLines(claim).reduce((s, e) => s + (e.options.full - e.options.cap), 0);
  return j * 1000 + fixes * 800 + over;
}

function topIssue(claim: Claim): string | undefined {
  const all = [...judgementFlags(claim.lines), ...blockingFlags(claim.lines)];
  const first = all[0];
  if (!first) return undefined;
  const line = claim.lines.find((l) => l.id === first.lineId);
  return line?.personalPurchase ? HIDDEN_LABEL : first.flag.whatsWrong;
}

/** Info notes finance should see while skimming the clean lane, e.g. "Amount confirmed by employee, image unclear". */
function notes(claim: Claim): string[] {
  return claim.lines
    .filter((l) => !l.removed)
    .flatMap((l) => l.flags.filter((f) => f.severity === "info" && f.code !== "ALCOHOL_SPLIT_OUT").map((f) => (l.personalPurchase ? HIDDEN_LABEL : f.whatsWrong)));
}

export function queue(viewer: Person) {
  requireViewer(viewer);
  const store = getStore();
  const visible = store.listClaims({ status: ["submitted"] }).filter((c) => canView(viewer, c));
  const item = (c: Claim) => ({
    claimId: c.id,
    employee: personById(c.employeeId)?.name ?? c.employeeId,
    submittedAt: c.submittedAt,
    lines: c.lines.filter((l) => !l.removed).length,
    claimable: claimable(c),
    issue: c.lane === "needs_judgement" ? topIssue(c) : undefined,
    notes: notes(c),
  });
  const clean = visible.filter((c) => c.lane === "clean").sort((a, b) => (a.submittedAt ?? "").localeCompare(b.submittedAt ?? ""));
  const judgement = visible.filter((c) => c.lane === "needs_judgement").sort((a, b) => attention(b) - attention(a));
  const payload = {
    viewer: viewer.name,
    lanes: {
      needsJudgement: { count: judgement.length, total: round2(judgement.reduce((s, c) => s + claimable(c), 0)), claims: judgement.map(item) },
      clean: { count: clean.length, total: round2(clean.reduce((s, c) => s + claimable(c), 0)), claimIds: clean.map((c) => c.id), claims: clean.map(item) },
    },
    approvedAwaitingPayment: store
      .listClaims({ status: ["approved", "partially_approved"] })
      .filter((c) => canView(viewer, c))
      .map((c) => ({ claimId: c.id, employee: personById(c.employeeId)?.name, approvedAmount: c.approvedAmount })),
  };
  return scrub(payload, sensitiveTerms(visible));
}

function pastSameCity(claim: Claim, line: LineItem) {
  const city = (line.city ?? line.receipt?.reading?.city.value ?? "").toLowerCase();
  if (!city) return [];
  return getStore()
    .listClaims({ employeeId: claim.employeeId })
    .filter((c) => c.id !== claim.id)
    .flatMap((c) =>
      c.lines
        .filter((l) => !l.removed && effectiveCategory(l) === "Hotel" && (l.city ?? l.receipt?.reading?.city.value ?? "").toLowerCase() === city)
        .map((l) => ({ claimId: c.id, date: l.date, nights: l.nights, perNight: l.ratePerNight, status: c.status })),
    );
}

function auditSummary(e: AuditEntry): string {
  const who = personById(e.actor)?.name ?? e.actor;
  const d = e.details as Record<string, unknown>;
  switch (e.type) {
    case "line.added":
      return `${who} added a line`;
    case "line.updated":
      return `${who} fixed ${(d.changes as string[] | undefined)?.join(", ") ?? "a line"}`;
    case "line.removed":
      return `${who} removed a line (${String(d.reason ?? "")})`;
    case "trip.recorded":
      return `${who} declared ${String(d.trips)} trips without receipts`;
    case "claim.submitted":
      return `${who} submitted (${String(d.lane)})`;
    case "decision.recorded":
      return `${(d.decidedBy as { name?: string } | undefined)?.name ?? who} decided: ${String(d.action)}${d.amount !== undefined ? ` ${formatInr(Number(d.amount))}` : ""}`;
    case "decision.refused":
      return `Decision refused: ${String(d.reason)}`;
    case "guard.alert":
      return `GUARD ALERT: ${String(d.message)}`;
    case "checks.run":
      return "Hisaab ran the checks";
    case "flag.raised":
      return `Flag raised: ${String(d.code)}`;
    case "receipt.read":
      return "Receipt read";
    case "guard.observed":
      return `Decision call observed: ${String(d.tool)}`;
  }
}

function recommendation(claim: Claim, lines: LineItem[]): string {
  const ex = exceptionLines(claim);
  if (ex.length > 0) {
    const l = lines.find((x) => x.id === ex[0]!.lineId)!;
    const reason = l.exceptionReason ?? l.employeeNote;
    const past = pastSameCity(claim, l);
    const pastText =
      past.length > 0
        ? ` Past stays in the same city: ${past.map((p) => `${p.perNight !== undefined ? formatInr(p.perNight) : "?"} a night (${p.date ?? "date unknown"})`).join(", ")}.`
        : "";
    return reason
      ? `Likely a fair exception if the stated reason holds ("${reason}"); the reason is outside the employee's control.${pastText} The decision is yours.`
      : `No reason was given for going over the limit.${pastText} The decision is yours.`;
  }
  const fixes = blockingFlags(claim.lines);
  if (fixes.length > 0) return `Submitted with ${fixes.length} problem${fixes.length > 1 ? "s" : ""} the employee couldn't fix. The decision is yours.`;
  const j = judgementFlags(claim.lines);
  if (j.length > 0) return `${j.length} item${j.length > 1 ? "s need" : " needs"} a judgement call. The decision is yours.`;
  return "No problems found by the checks. The decision is yours.";
}

export function caseFile(viewer: Person, claimId: string) {
  requireViewer(viewer);
  const store = getStore();
  const claim = store.getClaim(claimId);
  if (!claim || !canView(viewer, claim)) throw new ViewError(`No claim ${claimId} that you can see.`);
  const employee = personById(claim.employeeId);
  const live = claim.lines.filter((l) => !l.removed);
  const ex = exceptionLines(claim);
  const firstEx = ex[0] ? live.find((l) => l.id === ex[0]!.lineId) : undefined;
  const headlineLine = firstEx ?? live[0];
  const lane = claim.lane === "needs_judgement" ? "Needs judgement" : claim.lane === "clean" ? "Clean" : claim.status;
  const headline = `${lane} · ${employee?.name ?? claim.employeeId} · ${
    headlineLine
      ? headlineLine.personalPurchase
        ? "personal purchase"
        : `${effectiveCategory(headlineLine) ?? headlineLine.category}${headlineLine.city ?? headlineLine.receipt?.reading?.city.value ? `, ${headlineLine.city ?? headlineLine.receipt?.reading?.city.value}` : ""}`
      : "no lines"
  }`;
  const problems = live.flatMap((l) =>
    l.flags.filter((f) => f.severity !== "info").map((f) => ({ lineId: l.id, severity: f.severity, whatsWrong: f.whatsWrong, rule: f.rule, howToFix: f.howToFix })),
  );
  const calculations = live.flatMap((l) =>
    l.flags
      .filter((f) => f.data && (f.code.includes("OVER_LIMIT") || f.code === "ALCOHOL_SPLIT_OUT" || f.code === "NO_RECEIPT_DECLARATION"))
      .map((f) => ({ lineId: l.id, code: f.code, numbers: f.data })),
  );
  const evidence = live.map((l) => ({
    lineId: l.id,
    receipt: l.receipt?.reading
      ? `${l.receipt.reading.total.confidence >= 0.85 && l.receipt.reading.date.confidence >= 0.85 ? "clear" : "unclear"} receipt${l.amountConfirmedByEmployee ? ", amount confirmed by employee" : ""}`
      : l.trips
        ? `no-receipt declaration, ${l.trips.length} trips`
        : l.proof === "payment_sms"
          ? "payment SMS"
          : "no receipt",
    stay: effectiveCategory(l) === "Hotel" ? { checkIn: l.date ?? l.receipt?.reading?.date.value, nights: l.nights ?? l.receipt?.reading?.nights?.value } : undefined,
    employeeNote: l.personalPurchase ? undefined : (l.exceptionReason ?? l.employeeNote),
    pastSameCity: effectiveCategory(l) === "Hotel" ? pastSameCity(claim, l) : undefined,
    fixesByEmployee: l.fixes.map((f) => f.field),
  }));
  const options = ex.map((e) => ({
    lineId: e.lineId,
    decidedBy: e.decidedBy,
    decided: e.decided,
    options: [
      { id: "full", label: `Approve ${formatInr(e.options.full)}`, amount: e.options.full },
      { id: "cap", label: `Approve ${formatInr(e.options.cap)} (cap)`, amount: e.options.cap },
      { id: "other", label: "Approve another amount", amount: null },
    ],
  }));
  const payload = {
    headline,
    claim: {
      claimId: claim.id,
      employee: employee?.name,
      status: claim.status,
      lane: claim.lane,
      submittedAt: claim.submittedAt,
      claimableTotal: claimable(claim),
      submitNote: claim.submitNote,
    },
    lines: redactedLines(claim),
    removedByEmployee: claim.lines.filter((l) => l.removed).map((l) => ({ lineId: l.id, reason: l.removedReason, description: l.personalPurchase ? "personal purchase (details hidden)" : l.description })),
    problems,
    calculations,
    evidence,
    options,
    recommendation: recommendation(claim, live),
    decisions: claim.decisions.map((d) => ({ action: d.action, amount: d.amount, by: d.decidedBy.name, at: d.at, lineId: d.lineId })),
    audit: store.listAudit({ claimId: claim.id }).map((e) => ({ at: e.at, what: auditSummary(e) })),
  };
  return scrub(payload, sensitiveTerms([claim]));
}

export function signoffSummary(viewer: Person, claimId?: string) {
  requireViewer(viewer);
  const store = getStore();
  const claims = (claimId ? [store.getClaim(claimId)].filter((c): c is Claim => !!c) : store.listClaims({ status: ["submitted"] })).filter((c) => canView(viewer, c));
  const summaries = claims.map((c) => {
    const live = c.lines.filter((l) => !l.removed);
    const fixed = c.lines.flatMap((l) => l.fixes.map((f) => (l.personalPurchase ? `${f.field} (personal purchase line)` : `${l.description}: ${f.field}`)));
    return {
      claimId: c.id,
      employee: personById(c.employeeId)?.name,
      lane: c.lane,
      total: claimable(c),
      lines: redactedLines(c).map((l) => `${l.description} (${l.category}): ${formatInr(l.claimable)}`),
      flagged: live.flatMap((l) => l.flags.filter((f) => f.severity !== "info").map((f) => (l.personalPurchase ? "personal purchase (details hidden)" : f.whatsWrong))),
      notes: live.flatMap((l) => l.flags.filter((f) => f.severity === "info").map((f) => (l.personalPurchase ? "personal purchase (details hidden)" : f.whatsWrong))),
      fixedByEmployeeBeforeSubmitting: fixed,
      removedByEmployee: c.lines.filter((l) => l.removed).length,
      exceptions: exceptionLines(c).filter((e) => !e.decided).length,
    };
  });
  return scrub({ viewer: viewer.name, claims: summaries }, sensitiveTerms(claims));
}
