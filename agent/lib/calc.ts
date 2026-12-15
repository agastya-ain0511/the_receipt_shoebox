// Pure calculators. Every number Hisaab tells anyone comes from here, never
// from the model. Amounts are rupees; results are rounded to paise.
import faresJson from "./data/fares.json" with { type: "json" };
import { hotelLimitPerNight, policy, type Grade } from "./policy";

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const formatInr = (n: number): string => {
  const fixed = Number.isInteger(round2(n)) ? String(round2(n)) : round2(n).toFixed(2);
  const [whole, frac] = fixed.split(".") as [string, string | undefined];
  // Indian grouping: last three digits, then pairs.
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  const grouped = rest ? `${rest},${last3}` : last3;
  return `₹${grouped}${frac ? `.${frac}` : ""}`;
};

export interface ManagerOption {
  id: "full" | "cap" | "other";
  label: string;
  amount: number | null;
}

export interface HotelLimitResult {
  city: string;
  grade: Grade;
  nights: number;
  amountPerNight: number;
  limitPerNight: number;
  cityInPolicy: boolean;
  claimedTotal: number;
  capTotal: number;
  overPerNight: number;
  overTotal: number;
  withinLimit: boolean;
  /** Who decides the exception: the manager, or the finance head above the threshold. */
  decidedBy: "none" | "manager" | "finance_head";
  options: ManagerOption[];
}

export function hotelLimit(input: {
  city: string;
  grade: Grade;
  nights: number;
  amountPerNight: number;
}): HotelLimitResult {
  if (!(input.nights > 0) || !Number.isFinite(input.nights)) throw new Error("nights must be a positive number");
  if (!(input.amountPerNight >= 0)) throw new Error("amountPerNight must be zero or more");
  const { limit, cityKnown } = hotelLimitPerNight(input.city, input.grade);
  const claimedTotal = round2(input.amountPerNight * input.nights);
  const capTotal = round2(limit * input.nights);
  const overPerNight = round2(Math.max(0, input.amountPerNight - limit));
  const overTotal = round2(Math.max(0, claimedTotal - capTotal));
  const withinLimit = overTotal === 0;
  const decidedBy = withinLimit
    ? "none"
    : overTotal > policy.exceptions.financeHeadOverageAbove
      ? "finance_head"
      : "manager";
  const options: ManagerOption[] = withinLimit
    ? []
    : [
        { id: "full", label: `Approve ${formatInr(claimedTotal)}`, amount: claimedTotal },
        { id: "cap", label: `Approve ${formatInr(capTotal)} (cap)`, amount: capTotal },
        { id: "other", label: "Approve another amount", amount: null },
      ];
  return {
    city: input.city,
    grade: input.grade,
    nights: input.nights,
    amountPerNight: input.amountPerNight,
    limitPerNight: limit,
    cityInPolicy: cityKnown,
    claimedTotal,
    capTotal,
    overPerNight,
    overTotal,
    withinLimit,
    decidedBy,
    options,
  };
}

export interface ClaimTotalResult {
  grossTotal: number;
  excludedTotal: number;
  claimableTotal: number;
  headcount?: number;
  perHead?: number;
  perHeadLimit?: number;
  withinPerHeadLimit?: boolean;
}

export function claimTotal(input: {
  lines: { amount: number; label?: string }[];
  excluded?: { amount: number; label?: string }[];
  headcount?: number;
  perHeadLimit?: number;
}): ClaimTotalResult {
  const grossTotal = round2(input.lines.reduce((s, l) => s + l.amount, 0));
  const excludedTotal = round2((input.excluded ?? []).reduce((s, l) => s + l.amount, 0));
  if (excludedTotal > grossTotal) throw new Error("excluded amount can't be more than the total");
  const claimableTotal = round2(grossTotal - excludedTotal);
  const result: ClaimTotalResult = { grossTotal, excludedTotal, claimableTotal };
  if (input.headcount !== undefined) {
    if (!(input.headcount > 0) || !Number.isInteger(input.headcount)) throw new Error("headcount must be a whole number above 0");
    result.headcount = input.headcount;
    result.perHead = round2(claimableTotal / input.headcount);
    if (input.perHeadLimit !== undefined) {
      result.perHeadLimit = input.perHeadLimit;
      result.withinPerHeadLimit = result.perHead <= input.perHeadLimit;
    }
  }
  return result;
}

type FareMode = keyof typeof faresJson.modes;

export interface FareEstimate {
  known: boolean;
  from: string;
  to: string;
  mode: string;
  km?: number;
  expected?: number;
  low?: number;
  high?: number;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function estimateFare(input: { from: string; to: string; mode: string }): FareEstimate {
  const base = { from: input.from, to: input.to, mode: input.mode };
  const mode = faresJson.modes[input.mode as FareMode];
  if (!mode) return { known: false, ...base };
  const route = faresJson.routes.find(
    (r) =>
      (norm(r.a) === norm(input.from) && norm(r.b) === norm(input.to)) ||
      (norm(r.b) === norm(input.from) && norm(r.a) === norm(input.to)),
  );
  if (!route) return { known: false, ...base };
  const expected = Math.round(mode.base + Math.max(0, route.km - mode.baseKm) * mode.perKm);
  return {
    known: true,
    ...base,
    km: route.km,
    expected,
    low: Math.floor(expected * mode.low),
    high: Math.ceil(expected * mode.high),
  };
}

export interface TripCheck {
  tripId: string;
  amount: number;
  overPerTripCap: boolean;
  fare: FareEstimate;
  fareAboveEstimate: boolean;
  missingFields: string[];
}

export interface NoReceiptCheckResult {
  trips: TripCheck[];
  tripCount: number;
  total: number;
  monthTotalIncludingOtherClaims: number;
  perTripCap: number;
  monthlyCap: number;
  withinMonthlyCap: boolean;
  allTripsComplete: boolean;
  allTripsWithinCap: boolean;
  faresChecked: number;
  faresAboveEstimate: number;
  faresUnknownRoute: number;
}

export function checkNoReceiptTrips(
  trips: { id: string; date?: string; from?: string; to?: string; purpose?: string; amount: number; mode: string }[],
  otherNoReceiptSpendThisMonth = 0,
): NoReceiptCheckResult {
  const perTripCap = policy.localConveyance.noReceiptMaxPerTrip;
  const monthlyCap = policy.localConveyance.noReceiptMaxPerMonth;
  const checked = trips.map((t): TripCheck => {
    const missingFields = (["date", "from", "to", "purpose"] as const).filter(
      (f) => !t[f] || String(t[f]).trim() === "",
    );
    const fare = estimateFare({ from: t.from ?? "", to: t.to ?? "", mode: t.mode });
    return {
      tripId: t.id,
      amount: t.amount,
      overPerTripCap: t.amount > perTripCap,
      fare,
      fareAboveEstimate: fare.known && fare.high !== undefined && t.amount > fare.high,
      missingFields: [...missingFields],
    };
  });
  const total = round2(trips.reduce((s, t) => s + t.amount, 0));
  const monthTotal = round2(total + otherNoReceiptSpendThisMonth);
  return {
    trips: checked,
    tripCount: trips.length,
    total,
    monthTotalIncludingOtherClaims: monthTotal,
    perTripCap,
    monthlyCap,
    withinMonthlyCap: monthTotal <= monthlyCap,
    allTripsComplete: checked.every((c) => c.missingFields.length === 0),
    allTripsWithinCap: checked.every((c) => !c.overPerTripCap),
    faresChecked: checked.filter((c) => c.fare.known).length,
    faresAboveEstimate: checked.filter((c) => c.fareAboveEstimate).length,
    faresUnknownRoute: checked.filter((c) => !c.fare.known).length,
  };
}
