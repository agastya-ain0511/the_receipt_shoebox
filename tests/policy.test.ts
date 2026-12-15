import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import policyJson from "../agent/lib/data/policy.json" with { type: "json" };
import { hotelLimitPerNight, normaliseCategory, policy } from "../agent/lib/policy";
import { parsePolicyMarkdown } from "../agent/lib/policy-parse";

const skill = readFileSync(new URL("../agent/skills/travel-policy.md", import.meta.url), "utf8");

describe("policy skill", () => {
  it("parses the machine-readable block, and the tools' copy matches it exactly", () => {
    const parsed = parsePolicyMarkdown(skill);
    expect(parsed).toEqual(policyJson);
    expect(policy).toEqual(parsed);
  });

  it("is marked as sample values pending finance confirmation", () => {
    expect(skill).toMatch(/SAMPLE values pending finance confirmation/);
    expect(policy.sampleValuesPendingFinanceConfirmation).toBe(true);
  });

  it("has the sample limits", () => {
    expect(hotelLimitPerNight("Amritsar", "S1").limit).toBe(3500);
    expect(hotelLimitPerNight("amritsar", "S2").limit).toBe(4500);
    expect(hotelLimitPerNight("Moga", "S1")).toEqual({ limit: 3000, cityKnown: false });
    expect(policy.meals).toEqual({ teamPerHead: 750, clientEntertainmentPerHead: 1000 });
    expect(policy.localConveyance).toEqual({ noReceiptMaxPerTrip: 250, noReceiptMaxPerMonth: 3000 });
    expect(policy.exceptions.financeHeadOverageAbove).toBe(5000);
    expect(policy.confidenceThreshold).toBe(0.85);
    expect(policy.alcohol.reimbursable).toBe(false);
  });

  it("rejects a skill whose block is missing or broken", () => {
    expect(() => parsePolicyMarkdown("# no block")).toThrow(/Machine-readable values/);
    expect(() => parsePolicyMarkdown('## Machine-readable values\n\n```json\n{"version": 1}\n```')).toThrow();
  });

  it("normalises categories", () => {
    expect(normaliseCategory("Travel - Fuel")).toBe("Travel – Fuel");
    expect(normaliseCategory("hotel")).toBe("Hotel");
    expect(normaliseCategory("Travel")).toBeUndefined();
  });
});
