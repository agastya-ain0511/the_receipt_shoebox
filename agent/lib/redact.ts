// Privacy by default: anything built for a manager or for Slack goes through
// here. A personal-purchase line shows only "personal purchase (details
// hidden)" and its amount. As a second layer, scrub() replaces any item name
// or vendor from a personal-purchase receipt that still appears anywhere in a
// payload.
import { CATEGORIES } from "./policy";
import type { Claim, Flag, LineItem } from "./types";

export const HIDDEN_LABEL = "personal purchase (details hidden)";

export function isPersonal(line: LineItem): boolean {
  return !!line.personalPurchase;
}

/** Item names, vendor and notes from personal-purchase receipts: words that must never leave the employee's chat. */
export function sensitiveTerms(claims: Claim[]): string[] {
  const terms = new Set<string>();
  for (const c of claims) {
    for (const l of c.lines) {
      if (!isPersonal(l)) continue;
      const r = l.receipt?.reading;
      for (const item of r?.lineItems ?? []) {
        terms.add(item.description);
        // Also the first word of each item (the brand name), when it's distinctive.
        const first = item.description.split(/\s+/)[0];
        if (first && first.length >= 5) terms.add(first);
      }
      if (r?.vendor.value) terms.add(r.vendor.value);
      if (l.vendor) terms.add(l.vendor);
      // The employee's own description can name the items, unless it's just the category.
      if (l.description && l.description !== HIDDEN_LABEL && !CATEGORIES.some((c) => c.toLowerCase() === l.description.toLowerCase())) {
        terms.add(l.description);
      }
    }
  }
  return [...terms].filter((t) => t.trim().length >= 4).sort((a, b) => b.length - a.length);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Deep-replaces sensitive terms in every string of a JSON-like value. */
export function scrub<T>(value: T, terms: string[]): T {
  if (terms.length === 0) return value;
  const re = new RegExp(terms.map(escapeRe).join("|"), "gi");
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(re, "[hidden]");
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

function redactFlag(flag: Flag, personal: boolean): Flag {
  if (!personal) return flag;
  return {
    code: flag.code,
    severity: flag.severity,
    whatsWrong: flag.code === "PERSONAL_PURCHASE" ? "A personal purchase is on this line (details hidden)." : "Details hidden: personal purchase.",
    rule: flag.rule,
    howToFix: "The employee has been asked privately.",
  };
}

export interface RedactedLine {
  lineId: string;
  category: string;
  description: string;
  vendor?: string;
  date?: string;
  city?: string;
  claimed: number | null;
  claimable: number;
  excluded: { label: string; amount: number }[];
  receipt?: { vendor?: string | null; date?: string | null; total?: number | null; confidence?: number; items?: { description: string; amount: number | null }[] };
  employeeNote?: string;
  flags: Flag[];
  personalPurchase?: true;
}

export function redactLine(line: LineItem, amounts: { claimed: number | null; claimable: number; category: string }): RedactedLine {
  const personal = isPersonal(line);
  const r = line.receipt?.reading;
  if (personal) {
    return {
      lineId: line.id,
      category: amounts.category,
      description: HIDDEN_LABEL,
      claimed: amounts.claimed,
      claimable: amounts.claimable,
      excluded: [],
      flags: line.flags.map((f) => redactFlag(f, true)),
      personalPurchase: true,
    };
  }
  return {
    lineId: line.id,
    category: amounts.category,
    description: line.description,
    vendor: line.vendor ?? r?.vendor.value ?? undefined,
    date: line.date ?? r?.date.value ?? undefined,
    city: line.city ?? r?.city.value ?? undefined,
    claimed: amounts.claimed,
    claimable: amounts.claimable,
    excluded: line.excluded.map((e) => ({ label: e.label, amount: e.amount })),
    receipt: r
      ? {
          vendor: r.vendor.value,
          date: r.date.value,
          total: r.total.value,
          confidence: Math.min(r.total.confidence, r.date.confidence, r.vendor.confidence),
          items: r.lineItems.map((i) => ({ description: i.description, amount: i.amount })),
        }
      : undefined,
    employeeNote: line.employeeNote ?? line.exceptionReason,
    flags: line.flags,
  };
}
