import { describe, expect, it } from "vitest";
import { checkNoReceiptTrips, claimTotal, estimateFare, formatInr, hotelLimit } from "../agent/lib/calc";

describe("hotel_limit", () => {
  it("works out Rakesh's wedding-season stay: ₹9,600 claimed, ₹7,000 cap, ₹2,600 over", () => {
    const r = hotelLimit({ city: "Amritsar", grade: "S1", nights: 2, amountPerNight: 4800 });
    expect(r.limitPerNight).toBe(3500);
    expect(r.claimedTotal).toBe(9600);
    expect(r.capTotal).toBe(7000);
    expect(r.overPerNight).toBe(1300);
    expect(r.overTotal).toBe(2600);
    expect(r.withinLimit).toBe(false);
    expect(r.decidedBy).toBe("manager");
    expect(r.options.map((o) => [o.id, o.amount])).toEqual([
      ["full", 9600],
      ["cap", 7000],
      ["other", null],
    ]);
    expect(r.options.map((o) => o.label)).toEqual(["Approve ₹9,600", "Approve ₹7,000 (cap)", "Approve another amount"]);
  });

  it("passes a hotel just under the limit", () => {
    expect(hotelLimit({ city: "Amritsar", grade: "S1", nights: 1, amountPerNight: 3490 }).withinLimit).toBe(true);
  });

  it("sends overages above ₹5,000 to the finance head", () => {
    expect(hotelLimit({ city: "Amritsar", grade: "S1", nights: 3, amountPerNight: 5400 }).decidedBy).toBe("finance_head");
  });
});

describe("claim_total", () => {
  it("splits out drinks: ₹5,250 claimable at ₹656.25 a head for 8", () => {
    const r = claimTotal({ lines: [{ amount: 6450 }], excluded: [{ amount: 1200, label: "Beer" }], headcount: 8, perHeadLimit: 1000 });
    expect(r).toEqual({ grossTotal: 6450, excludedTotal: 1200, claimableTotal: 5250, headcount: 8, perHead: 656.25, perHeadLimit: 1000, withinPerHeadLimit: true });
  });

  it("refuses impossible inputs", () => {
    expect(() => claimTotal({ lines: [{ amount: 100 }], excluded: [{ amount: 200 }] })).toThrow();
    expect(() => claimTotal({ lines: [{ amount: 100 }], headcount: 0 })).toThrow();
  });
});

describe("no-receipt trips and fares", () => {
  const trips = Array.from({ length: 14 }, (_, i) => ({ id: `t${i}`, date: "2026-12-02", from: "Model Town", to: i % 2 ? "CMC Hospital" : "DMC Hospital", purpose: "Doctor visits", amount: 180, mode: "auto" }));

  it("14 × ₹180 = ₹2,520, within the ₹3,000 monthly cap and the ₹250 per-trip cap", () => {
    const r = checkNoReceiptTrips(trips);
    expect(r.total).toBe(2520);
    expect(r.withinMonthlyCap).toBe(true);
    expect(r.allTripsWithinCap).toBe(true);
    expect(r.allTripsComplete).toBe(true);
    expect(r.faresAboveEstimate).toBe(0);
    expect(r.faresChecked).toBe(14);
  });

  it("counts other no-receipt spend this month toward the cap", () => {
    expect(checkNoReceiptTrips(trips, 600).withinMonthlyCap).toBe(false);
  });

  it("estimates fares from the distance table, and says when a route is unknown", () => {
    const f = estimateFare({ from: "DMC Hospital", to: "Model Town", mode: "auto" });
    expect(f).toMatchObject({ known: true, km: 7.5, expected: 147 });
    expect(f.low! <= 180 && 180 <= f.high!).toBe(true);
    expect(estimateFare({ from: "Moga", to: "Model Town", mode: "auto" }).known).toBe(false);
  });

  it("formats rupees the Indian way", () => {
    expect(formatInr(9600)).toBe("₹9,600");
    expect(formatInr(656.25)).toBe("₹656.25");
    expect(formatInr(125000)).toBe("₹1,25,000");
  });
});
