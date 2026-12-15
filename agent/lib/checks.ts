// Deterministic checks on one claim line. Every flag has three parts (what's
// wrong, the rule, how to fix it) and talks about the receipt, never the
// person. Severity decides the route: "fix" is for the employee to sort out
// privately, "judgement" goes to a person, "info" is shown but not blocking.
import { checkNoReceiptTrips, claimTotal, formatInr, hotelLimit, round2 } from "./calc";
import { candidateFromLine, findDuplicates } from "./duplicates";
import { CATEGORY, normaliseCategory, policy, type Category } from "./policy";
import type { Claim, Flag, LineItem, Person, ReceiptReading, ReceiptType } from "./types";

const T = () => policy.confidenceThreshold;

const isConfident = <V>(f: { value: V | null; confidence: number } | undefined): f is { value: V; confidence: number } =>
  !!f && f.value !== null && f.value !== undefined && f.confidence >= T();

const CATEGORIES_FOR_RECEIPT: Record<ReceiptType, Category[]> = {
  fuel: [CATEGORY.fuel],
  hotel: [CATEGORY.hotel],
  restaurant: [CATEGORY.teamMeal, CATEGORY.clientEntertainment],
  pharmacy: [CATEGORY.samples],
  mobile_recharge: [CATEGORY.mobile],
  transport_ticket: [CATEGORY.intercity, CATEGORY.localConveyance],
  stationery: [CATEGORY.officeSupplies],
  other: [],
};

/** The policy category a line falls under, allowing the coarse "Travel" group when the receipt makes it clear. */
export function effectiveCategory(line: LineItem): Category | undefined {
  const exact = normaliseCategory(String(line.category));
  if (exact) return exact;
  const type = line.receipt?.reading?.receiptType;
  if (String(line.category).trim().toLowerCase() === "travel" && isConfident(type)) {
    if (type.value === "fuel") return CATEGORY.fuel;
    if (type.value === "transport_ticket") return CATEGORY.intercity;
  }
  if (String(line.category).trim().toLowerCase() === "travel" && line.trips && line.trips.length > 0) return CATEGORY.localConveyance;
  return undefined;
}

/** The amount the line is worth before exclusions: the employee's confirmed figure, else a confident reading, else what was typed. */
export function effectiveAmount(line: LineItem): number | null {
  if (line.trips && line.trips.length > 0) return round2(line.trips.reduce((s, t) => s + t.amount, 0));
  if (line.amountConfirmedByEmployee && line.claimedAmount !== null) return line.claimedAmount;
  const total = line.receipt?.reading?.total;
  if (isConfident(total)) return total.value;
  return line.receipt ? null : line.claimedAmount;
}

export function lineClaimable(line: LineItem): number {
  if (line.removed) return 0;
  const amount = effectiveAmount(line);
  if (amount === null) return 0;
  return claimTotal({ lines: [{ amount }], excluded: line.excluded }).claimableTotal;
}

/** Alcohol lines the reader tagged, which policy never reimburses. */
export function alcoholParts(reading: ReceiptReading | undefined): { label: string; amount: number }[] {
  if (!reading || policy.alcohol.reimbursable) return [];
  return reading.lineItems
    .filter((l) => l.kind === "alcohol" && l.amount !== null)
    .map((l) => ({ label: l.description, amount: l.amount as number }));
}

export function looksLikePersonalPurchase(line: LineItem): boolean {
  const r = line.receipt?.reading;
  if (!r) return false;
  const pharmacy = r.receiptType.value === "pharmacy";
  const self = /patient:\s*self|personal|retail medicines/i.test(r.notes ?? "");
  return pharmacy && (self || !line.samplesFor);
}

export interface CheckContext {
  claim: Claim;
  employee: Person;
  allClaims: Claim[];
}

export interface CheckResult {
  flags: Flag[];
  checksRun: string[];
  claimable: number;
}

const flag = (f: Flag): Flag => f;

/** True when `other` was added before `line` (so only the later copy is flagged as the duplicate). */
function isEarlier(otherClaim: Claim, otherLineId: string, ctx: CheckContext, line: LineItem): boolean {
  if (otherClaim.id === ctx.claim.id) {
    const ids = ctx.claim.lines.map((l) => l.id);
    return ids.indexOf(otherLineId) < ids.indexOf(line.id);
  }
  return otherClaim.createdAt < ctx.claim.createdAt || (otherClaim.createdAt === ctx.claim.createdAt && otherClaim.id < ctx.claim.id);
}

export function checkLine(line: LineItem, ctx: CheckContext): CheckResult {
  const flags: Flag[] = [];
  const checksRun: string[] = [];
  if (line.removed) return { flags, checksRun: ["removed"], claimable: 0 };

  const reading = line.receipt?.reading;
  const category = effectiveCategory(line);
  const amount = effectiveAmount(line);

  // 1. Category -------------------------------------------------------------
  checksRun.push("category");
  if (!category) {
    flags.push(
      flag({
        code: "CATEGORY_UNKNOWN",
        severity: "fix",
        whatsWrong: `"${line.category}" isn't one of the policy categories.`,
        rule: `Claims use the policy categories: ${policy.categories.join("; ")}.`,
        howToFix: "Pick the category that fits this bill, and I'll update it.",
      }),
    );
  }

  // 2. Mobile and internet: covered by the allowance ---------------------------
  checksRun.push("mobile_allowance");
  const isRecharge = reading?.receiptType.value === "mobile_recharge" || category === CATEGORY.mobile;
  if (isRecharge) {
    flags.push(
      flag({
        code: "MOBILE_COVERED_BY_ALLOWANCE",
        severity: "fix",
        whatsWrong: "This is a mobile recharge, which the monthly phone allowance already covers.",
        rule: `Mobile and internet costs are covered by the phone allowance (${formatInr(ctx.employee.phoneAllowanceMonthly)} a month for this employee) and can't be claimed separately.`,
        howToFix: "Changing the category won't change this. I can remove the line from the claim.",
        data: { phoneAllowanceMonthly: ctx.employee.phoneAllowanceMonthly },
      }),
    );
  }

  // 3. Personal purchase (pharmacy) ------------------------------------------
  checksRun.push("personal_purchase");
  const personal = looksLikePersonalPurchase(line);
  if (personal && !line.samplesFor) {
    flags.push(
      flag({
        code: "PERSONAL_PURCHASE",
        severity: "fix",
        whatsWrong: "This bill looks like a personal pharmacy purchase rather than product samples.",
        rule: "Samples are only product samples bought for business, with the doctor, chemist or customer they were for. Personal medicines aren't reimbursable.",
        howToFix: "If it was a personal buy, that's fine: I can remove it from the claim. If these were samples, tell me who they were for.",
      }),
    );
  } else if (category === CATEGORY.samples && !line.samplesFor) {
    flags.push(
      flag({
        code: "SAMPLES_RECIPIENT_MISSING",
        severity: "fix",
        whatsWrong: "This samples line doesn't say who the samples were for.",
        rule: "Samples need the doctor, chemist or customer they were for.",
        howToFix: "Tell me the doctor, chemist or customer, and I'll add it.",
      }),
    );
  }

  // 4. Category vs receipt type ----------------------------------------------
  checksRun.push("category_matches_receipt");
  const receiptType = reading?.receiptType;
  if (category && isConfident(receiptType) && !isRecharge && !personal) {
    const allowed = CATEGORIES_FOR_RECEIPT[receiptType.value];
    if (allowed.length > 0 && !allowed.includes(category)) {
      flags.push(
        flag({
          code: "CATEGORY_MISMATCH",
          severity: "fix",
          whatsWrong: `This looks like a ${receiptType.value.replace("_", " ")} bill, but the line is filed under ${category}.`,
          rule: "Each bill goes under the policy category that matches it, so the right limit applies.",
          howToFix: `I can move it to ${allowed.join(" or ")}.`,
          data: { suggested: allowed },
        }),
      );
    }
  }

  // 5. Receipt present, or a declaration -------------------------------------
  checksRun.push("proof");
  const hasTrips = !!line.trips && line.trips.length > 0;
  if (!line.receipt && !hasTrips && line.proof !== "payment_sms" && !isRecharge) {
    flags.push(
      flag({
        code: "RECEIPT_MISSING",
        severity: "fix",
        whatsWrong: "There's no receipt for this line.",
        rule:
          category === CATEGORY.localConveyance
            ? `Local conveyance prefers a receipt; without one, a no-receipt declaration is allowed up to ${formatInr(policy.localConveyance.noReceiptMaxPerTrip)} a trip and ${formatInr(policy.localConveyance.noReceiptMaxPerMonth)} a month.`
            : "Each line needs a receipt, or a UPI/card payment SMS or screenshot.",
        howToFix:
          category === CATEGORY.localConveyance
            ? "Send the receipt, or tell me each trip (date, from, to, purpose, fare) and I'll make a no-receipt declaration."
            : "Send a photo of the receipt, or the UPI/card payment SMS.",
      }),
    );
  }

  // 6. Confidence: ask, don't guess --------------------------------------------
  checksRun.push("confidence");
  if (reading) {
    const total = reading.total;
    if (!isConfident(total)) {
      if (line.amountConfirmedByEmployee && line.proof !== "payment_sms") {
        flags.push(
          flag({
            code: "AMOUNT_CONFIRMED_IMAGE_UNCLEAR",
            severity: "info",
            whatsWrong: `Amount confirmed by employee, image unclear (${formatInr(line.claimedAmount ?? 0)}).`,
            rule: "The amount on the receipt couldn't be read with confidence; the employee confirmed it without a payment SMS.",
            howToFix: "No action needed from the employee. Finance can ask for the payment SMS if it wants proof.",
          }),
        );
      } else if (!line.amountConfirmedByEmployee && line.proof !== "payment_sms") {
        const candidates = total.candidates && total.candidates.length > 0 ? total.candidates : [];
        flags.push(
          flag({
            code: "AMOUNT_UNREADABLE",
            severity: "fix",
            whatsWrong:
              candidates.length > 1
                ? `The amount on this bill isn't clear: it could be ${candidates.map(formatInr).join(" or ")}.`
                : "The amount on this bill isn't clear enough to read.",
            rule: `Hisaab asks about any field read with confidence below ${policy.confidenceThreshold}. ${category === CATEGORY.fuel ? "Fuel needs a readable date and amount, or a UPI/card payment SMS or screenshot." : ""}`.trim(),
            howToFix:
              candidates.length > 1
                ? `Tell me which is right (${candidates.map(formatInr).join(" or ")}), or send a clearer photo or the UPI/card payment SMS.`
                : "Tell me the amount, or send a clearer photo or the UPI/card payment SMS.",
            data: { candidates },
          }),
        );
      }
    }
    if (!isConfident(reading.date) && !line.date) {
      if (line.dateConfirmedByEmployee) {
        // confirmed by the employee; nothing to raise
      } else {
        flags.push(
          flag({
            code: "DATE_UNREADABLE",
            severity: "fix",
            whatsWrong: "The date on this bill can't be read.",
            rule: `Hisaab asks about any field read with confidence below ${policy.confidenceThreshold}.${category === CATEGORY.fuel ? " Fuel needs a readable date." : ""}`,
            howToFix: "Tell me the date of this bill, or send a clearer photo or the payment SMS.",
          }),
        );
      }
    }
    if (isConfident(total) && line.claimedAmount !== null && !line.amountConfirmedByEmployee && Math.abs(total.value - line.claimedAmount) >= 1) {
      flags.push(
        flag({
          code: "AMOUNT_MISMATCH",
          severity: "fix",
          whatsWrong: `The bill total is ${formatInr(total.value)}, but the line says ${formatInr(line.claimedAmount)}.`,
          rule: "The claimed amount has to match the receipt.",
          howToFix: `Tell me which is right. If the bill is right, I'll change the line to ${formatInr(total.value)}.`,
          data: { receiptTotal: total.value, claimed: line.claimedAmount },
        }),
      );
    }
  }

  // 7. Duplicates -------------------------------------------------------------
  checksRun.push("duplicates");
  {
    const matches = findDuplicates(candidateFromLine(line), ctx.allClaims, { employeeId: ctx.employee.id, excludeLineId: line.id }).filter(
      (m) => {
        const other = ctx.allClaims.find((c) => c.id === m.claimId)!;
        return isEarlier(other, m.lineId, ctx, line);
      },
    );
    const strong = matches.find((m) => m.level === "exact" || m.level === "likely");
    const weak = matches.find((m) => m.level === "possible");
    if (strong) {
      const where = strong.sameEmployee
        ? strong.claimId === ctx.claim.id
          ? "already in this claim"
          : `already in your earlier claim ${strong.claimId}`
        : "already part of another claim";
      flags.push(
        flag({
          code: "DUPLICATE",
          severity: strong.sameEmployee ? "fix" : "judgement",
          whatsWrong: `This bill is ${where}. It probably went in twice by mistake.`,
          rule: "A receipt can be claimed once.",
          howToFix: strong.sameEmployee
            ? "If it went in twice by mistake, I can remove this copy. If it was a different bill, send that bill."
            : "Finance will check it. If this is a different bill, a clearer photo of it helps.",
          data: { match: strong },
        }),
      );
    } else if (weak && !line.confirmedNotDuplicate) {
      flags.push(
        flag({
          code: "POSSIBLE_DUPLICATE",
          severity: "fix",
          whatsWrong: `This bill looks similar to one ${weak.sameEmployee ? `in claim ${weak.claimId}` : "in another claim"}.`,
          rule: "A receipt can be claimed once.",
          howToFix: "Is this a different bill? If yes, just say so. If it's the same one, I can remove this copy.",
          data: { match: weak },
        }),
      );
    }
  }

  // 8. Hotel limit ------------------------------------------------------------
  if (category === CATEGORY.hotel) {
    checksRun.push("hotel_limit");
    const nights = line.nights ?? reading?.nights?.value ?? undefined;
    const city = line.city ?? (isConfident(reading?.city) ? reading!.city.value : undefined);
    const perNight =
      line.ratePerNight ?? (amount !== null && nights ? round2(amount / nights) : (reading?.ratePerNight?.value ?? undefined));
    if (!nights || !city || !perNight) {
      flags.push(
        flag({
          code: "HOTEL_DETAILS_MISSING",
          severity: "fix",
          whatsWrong: `This hotel bill is missing ${[!city && "the city", !nights && "the number of nights", !perNight && "the rate"].filter(Boolean).join(" and ")}.`,
          rule: "Hotel limits are per night and depend on the city.",
          howToFix: "Tell me the missing detail and I'll check it against the limit.",
        }),
      );
    } else {
      const res = hotelLimit({ city, grade: ctx.employee.grade, nights, amountPerNight: perNight });
      if (!res.withinLimit) {
        const reason = line.exceptionReason ?? line.employeeNote;
        flags.push(
          flag({
            code: reason ? "HOTEL_OVER_LIMIT_EXCEPTION" : "HOTEL_OVER_LIMIT",
            severity: reason ? "judgement" : "fix",
            whatsWrong: `This hotel is ${formatInr(res.overPerNight)} a night over the ${city} limit of ${formatInr(res.limitPerNight)}, ${formatInr(res.overTotal)} over in total.`,
            rule: `Hotel limit for grade ${ctx.employee.grade} in ${city}: ${formatInr(res.limitPerNight)} a night. Over the limit, the ${res.decidedBy === "finance_head" ? "finance head" : "employee's manager"} decides, given a reason.`,
            howToFix: reason
              ? `Your reason ("${reason}") goes to the ${res.decidedBy === "finance_head" ? "finance head" : "manager"} with three options: ${res.options.map((o) => o.label).join(", ")}.`
              : "If there was a reason (for example the only room available), tell me and I'll send it to your manager with the bill.",
            data: { ...res },
          }),
        );
      }
    }
  }

  // 9. Meals: client details, alcohol, per-head limit ---------------------------
  if (category === CATEGORY.clientEntertainment || category === CATEGORY.teamMeal) {
    checksRun.push("meals");
    if (category === CATEGORY.clientEntertainment && (!line.clientName || !line.clientOrg)) {
      flags.push(
        flag({
          code: "CLIENT_DETAILS_MISSING",
          severity: "fix",
          whatsWrong: `This client entertainment bill doesn't have the client's ${!line.clientName && !line.clientOrg ? "name and organisation" : !line.clientName ? "name" : "organisation"}.`,
          rule: "Client entertainment needs the client's name and organisation.",
          howToFix: "Tell me who the client was and their organisation. If there was no client, I can file it as a team meal instead.",
        }),
      );
    }
    const alcohol = alcoholParts(reading);
    const alreadyExcluded = line.excluded.reduce((s, e) => s + e.amount, 0);
    if (alcohol.length > 0) {
      const alcoholTotal = round2(alcohol.reduce((s, a) => s + a.amount, 0));
      flags.push(
        flag({
          code: "ALCOHOL_SPLIT_OUT",
          severity: alreadyExcluded >= alcoholTotal ? "info" : "fix",
          whatsWrong: `The bill includes ${formatInr(alcoholTotal)} of drinks, which ${alreadyExcluded >= alcoholTotal ? "have been split out" : "need to be split out"}.`,
          rule: "Alcohol is never reimbursed; it's split out and the rest is claimed.",
          howToFix: alreadyExcluded >= alcoholTotal ? "Nothing to do: the rest of the bill is claimed." : "I'll split out the drinks and claim the rest.",
          data: { alcoholTotal },
        }),
      );
    }
    const headcount = line.headcount ?? (isConfident(reading?.headcount) ? reading!.headcount!.value : undefined);
    if (!headcount) {
      flags.push(
        flag({
          code: "HEADCOUNT_MISSING",
          severity: "fix",
          whatsWrong: "This meal bill doesn't say how many people ate.",
          rule: "Meal limits are per head.",
          howToFix: "Tell me how many people were there, including you.",
        }),
      );
    } else if (amount !== null) {
      const limit = category === CATEGORY.clientEntertainment ? policy.meals.clientEntertainmentPerHead : policy.meals.teamPerHead;
      const t = claimTotal({ lines: [{ amount }], excluded: line.excluded, headcount, perHeadLimit: limit });
      if (!t.withinPerHeadLimit) {
        const reason = line.exceptionReason;
        const cap = round2(limit * headcount);
        flags.push(
          flag({
            code: reason ? "PER_HEAD_OVER_LIMIT_EXCEPTION" : "PER_HEAD_OVER_LIMIT",
            severity: reason ? "judgement" : "fix",
            whatsWrong: `This comes to ${formatInr(t.perHead!)} a head, over the ${formatInr(limit)} limit.`,
            rule: `${category} is limited to ${formatInr(limit)} a head. Over the limit, the manager decides, given a reason.`,
            howToFix: reason
              ? `Your reason goes to your manager with options: claim ${formatInr(t.claimableTotal)} in full, ${formatInr(cap)} at the cap, or another amount.`
              : "If there was a reason, tell me and I'll send it to your manager.",
            data: { ...t, capTotal: cap },
          }),
        );
      }
    }
  }

  // 10. No-receipt local conveyance -------------------------------------------
  if (hasTrips) {
    checksRun.push("no_receipt_declaration");
    const others = ctx.allClaims
      .filter((c) => c.employeeId === ctx.employee.id && c.period === ctx.claim.period)
      .flatMap((c) => c.lines)
      .filter((l) => l.id !== line.id && !l.removed && l.trips)
      .reduce((s, l) => s + l.trips!.reduce((a, t) => a + t.amount, 0), 0);
    const res = checkNoReceiptTrips(line.trips!, others);
    const incomplete = res.trips.filter((t) => t.missingFields.length > 0);
    if (incomplete.length > 0) {
      flags.push(
        flag({
          code: "TRIP_DETAILS_MISSING",
          severity: "fix",
          whatsWrong: `${incomplete.length} of ${res.tripCount} trips are missing details (${[...new Set(incomplete.flatMap((t) => t.missingFields))].join(", ")}).`,
          rule: "Each no-receipt trip needs date, from, to and purpose.",
          howToFix: "Tell me the missing details for those trips.",
          data: { trips: incomplete.map((t) => t.tripId) },
        }),
      );
    }
    const overCap = res.trips.filter((t) => t.overPerTripCap);
    if (overCap.length > 0) {
      flags.push(
        flag({
          code: "TRIP_OVER_CAP",
          severity: "judgement",
          whatsWrong: `${overCap.length} trip${overCap.length > 1 ? "s are" : " is"} over the no-receipt limit of ${formatInr(res.perTripCap)} a trip.`,
          rule: `A no-receipt declaration is allowed up to ${formatInr(res.perTripCap)} a trip.`,
          howToFix: "A receipt for those trips would settle it; otherwise the manager decides.",
        }),
      );
    }
    if (!res.withinMonthlyCap) {
      flags.push(
        flag({
          code: "NO_RECEIPT_MONTHLY_CAP",
          severity: "judgement",
          whatsWrong: `No-receipt trips come to ${formatInr(res.monthTotalIncludingOtherClaims)} this month, over the ${formatInr(res.monthlyCap)} limit.`,
          rule: `No-receipt declarations are allowed up to ${formatInr(res.monthlyCap)} a month.`,
          howToFix: "Receipts for some trips would bring it under the limit; otherwise the manager decides.",
        }),
      );
    }
    if (res.faresAboveEstimate > 0) {
      flags.push(
        flag({
          code: "FARE_ABOVE_ESTIMATE",
          severity: "judgement",
          whatsWrong: `${res.faresAboveEstimate} fare${res.faresAboveEstimate > 1 ? "s are" : " is"} above the usual range for the route.`,
          rule: "No-receipt fares are checked against the estimate for the route.",
          howToFix: "If the route was different, tell me the right from and to. Otherwise the manager will look at it.",
          data: { trips: res.trips.filter((t) => t.fareAboveEstimate).map((t) => ({ id: t.tripId, amount: t.amount, high: t.fare.high })) },
        }),
      );
    }
    flags.push(
      flag({
        code: "NO_RECEIPT_DECLARATION",
        severity: "info",
        whatsWrong: `${res.tripCount} trips claimed without receipts, ${formatInr(res.total)} in total (${formatInr(res.monthTotalIncludingOtherClaims)} this month, limit ${formatInr(res.monthlyCap)}).`,
        rule: `No-receipt declarations: up to ${formatInr(res.perTripCap)} a trip and ${formatInr(res.monthlyCap)} a month. Fares checked against the estimate.`,
        howToFix: `${res.faresChecked} fares checked against the route estimate${res.faresUnknownRoute > 0 ? `, ${res.faresUnknownRoute} on routes not in the fare table` : ""}.`,
        data: { ...res, trips: undefined },
      }),
    );
  }

  // Most important first, so the employee is asked about the thing that matters most.
  flags.sort((a, b) => priority(a) - priority(b));
  return { flags, checksRun, claimable: lineClaimable(line) };
}

const ORDER = [
  "DUPLICATE",
  "POSSIBLE_DUPLICATE",
  "PERSONAL_PURCHASE",
  "MOBILE_COVERED_BY_ALLOWANCE",
  "CATEGORY_UNKNOWN",
  "CATEGORY_MISMATCH",
  "RECEIPT_MISSING",
  "AMOUNT_UNREADABLE",
  "AMOUNT_MISMATCH",
  "DATE_UNREADABLE",
  "CLIENT_DETAILS_MISSING",
  "SAMPLES_RECIPIENT_MISSING",
  "HEADCOUNT_MISSING",
  "HOTEL_DETAILS_MISSING",
  "TRIP_DETAILS_MISSING",
];
function priority(f: Flag): number {
  const sev = f.severity === "fix" ? 0 : f.severity === "judgement" ? 100 : 200;
  const i = ORDER.indexOf(f.code);
  return sev + (i === -1 ? 50 : i);
}

export function blockingFlags(lines: LineItem[]): { lineId: string; flag: Flag }[] {
  return lines.filter((l) => !l.removed).flatMap((l) => l.flags.filter((f) => f.severity === "fix").map((f) => ({ lineId: l.id, flag: f })));
}

export function judgementFlags(lines: LineItem[]): { lineId: string; flag: Flag }[] {
  return lines.filter((l) => !l.removed).flatMap((l) => l.flags.filter((f) => f.severity === "judgement").map((f) => ({ lineId: l.id, flag: f })));
}
