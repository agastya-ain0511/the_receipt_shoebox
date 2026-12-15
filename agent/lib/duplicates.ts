// Duplicate detection: image fingerprints plus vendor, date and amount.
// Receipts printed from one template look alike (two different fuel bills can
// be closer than a crop of the same bill), so a visual match alone is never
// enough to call something a likely duplicate: the fields must agree too.
import { minRotatedDistance } from "./hash";
import { policy } from "./policy";
import type { Claim, LineItem, ReadField, StoredReceipt } from "./types";

/** dHash distance (out of 256) at or below which two images look like the same bill. */
export const VISUAL_MATCH_MAX_DISTANCE = 32;

export type MatchLevel = "exact" | "likely" | "possible";

export interface DuplicateCandidate {
  imageSha256?: string;
  imageDhash?: string[] | null;
  vendor?: ReadField<string> | string | null;
  date?: ReadField<string> | string | null;
  amount?: ReadField<number> | number | null;
}

export interface DuplicateMatch {
  level: MatchLevel;
  claimId: string;
  claimStatus: Claim["status"];
  lineId: string;
  sameEmployee: boolean;
  visualDistance: number | null;
  reasons: string[];
}

interface Norm<T> {
  values: T[];
  confident: boolean;
}

function normField<T>(f: ReadField<T> | T | null | undefined): Norm<T> {
  if (f === null || f === undefined) return { values: [], confident: false };
  if (typeof f === "object" && f !== null && "confidence" in (f as object)) {
    const rf = f as ReadField<T>;
    const values = rf.value !== null && rf.value !== undefined ? [rf.value] : (rf.candidates ?? []);
    return { values, confident: rf.value !== null && rf.confidence >= policy.confidenceThreshold };
  }
  return { values: [f as T], confident: true };
}

const normVendor = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function compare<T>(a: Norm<T>, b: Norm<T>, eq: (x: T, y: T) => boolean): "match" | "conflict" | "unknown" {
  if (a.values.length === 0 || b.values.length === 0) return "unknown";
  if (a.values.some((x) => b.values.some((y) => eq(x, y)))) return "match";
  return a.confident && b.confident ? "conflict" : "unknown";
}

function lineFields(line: LineItem): DuplicateCandidate {
  const r = line.receipt?.reading;
  return {
    imageSha256: line.receipt?.sha256,
    imageDhash: line.receipt?.dhash,
    vendor: line.vendor ?? r?.vendor ?? null,
    date: line.date ?? r?.date ?? null,
    amount: line.amountConfirmedByEmployee && line.claimedAmount !== null ? line.claimedAmount : (r?.total ?? line.claimedAmount),
  };
}

export function classify(a: DuplicateCandidate, b: DuplicateCandidate): { level: MatchLevel; visualDistance: number | null; reasons: string[] } | null {
  const reasons: string[] = [];
  if (a.imageSha256 && b.imageSha256 && a.imageSha256 === b.imageSha256) {
    return { level: "exact", visualDistance: 0, reasons: ["The image file is identical."] };
  }
  const visualDistance = a.imageDhash && b.imageDhash ? minRotatedDistance(b.imageDhash, a.imageDhash) : null;
  const visual = visualDistance !== null && visualDistance <= VISUAL_MATCH_MAX_DISTANCE;
  if (visual) reasons.push(`The images look like the same bill (difference ${visualDistance}/256, allowing for rotation).`);

  const amount = compare(normField(a.amount), normField(b.amount), (x, y) => Math.abs(x - y) < 1);
  const vendor = compare(normField(a.vendor), normField(b.vendor), (x, y) => normVendor(x) === normVendor(y));
  const date = compare(normField(a.date), normField(b.date), (x, y) => x === y);
  const results = { amount, vendor, date };
  const matches = Object.values(results).filter((r) => r === "match").length;
  const conflicts = Object.values(results).filter((r) => r === "conflict").length;
  for (const [k, v] of Object.entries(results)) {
    if (v === "match") reasons.push(`Same ${k}.`);
    if (v === "conflict") reasons.push(`Different ${k}.`);
  }

  if (conflicts === 0 && ((visual && matches >= 1) || matches === 3)) return { level: "likely", visualDistance, reasons };
  if (conflicts === 0 && (visual || matches >= 2)) return { level: "possible", visualDistance, reasons };
  return null;
}

/**
 * Compares a candidate receipt with every other line in every claim, the
 * employee's own and everyone else's. Removed lines and the line itself are skipped.
 */
export function findDuplicates(
  candidate: DuplicateCandidate,
  claims: Claim[],
  opts: { employeeId: string; excludeLineId?: string },
): DuplicateMatch[] {
  const out: DuplicateMatch[] = [];
  for (const claim of claims) {
    for (const line of claim.lines) {
      if (line.removed || line.id === opts.excludeLineId) continue;
      if (!line.receipt && line.claimedAmount === null) continue;
      const res = classify(candidate, lineFields(line));
      if (res) {
        out.push({
          level: res.level,
          claimId: claim.id,
          claimStatus: claim.status,
          lineId: line.id,
          sameEmployee: claim.employeeId === opts.employeeId,
          visualDistance: res.visualDistance,
          reasons: res.reasons,
        });
      }
    }
  }
  const rank = { exact: 0, likely: 1, possible: 2 } as const;
  return out.sort((x, y) => rank[x.level] - rank[y.level]);
}

export function candidateFromLine(line: LineItem): DuplicateCandidate {
  return lineFields(line);
}

export function candidateFromReceipt(receipt: StoredReceipt): DuplicateCandidate {
  const r = receipt.reading;
  return { imageSha256: receipt.sha256, imageDhash: receipt.dhash, vendor: r?.vendor, date: r?.date, amount: r?.total };
}
