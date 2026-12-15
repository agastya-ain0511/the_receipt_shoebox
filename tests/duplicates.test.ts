import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classify, VISUAL_MATCH_MAX_DISTANCE } from "../agent/lib/duplicates";
import { dhashRotations, minRotatedDistance, sha256Hex } from "../agent/lib/hash";
import { readings } from "./helpers";

const fixture = (name: string) => readFileSync(new URL(`../evals/fixtures/receipts/${readings[name]!.file}`, import.meta.url));
const cand = (name: string) => {
  const r = readings[name]!;
  return { imageSha256: r.sha256, imageDhash: r.dhash, vendor: r.reading.vendor, date: r.reading.date, amount: r.reading.total };
};

describe("image fingerprints", () => {
  it("hashes the fixture files the same way the generator recorded", async () => {
    const bytes = fixture("fuel-blurry-rotated");
    expect(sha256Hex(bytes)).toBe(readings["fuel-blurry-rotated"]!.sha256);
    expect(await dhashRotations(bytes)).toEqual(readings["fuel-blurry-rotated"]!.dhash);
  });

  it("returns null for formats it can't decode instead of guessing", async () => {
    expect(await dhashRotations(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBeNull();
  });

  it.each(["fuel-blurry-crop", "fuel-blurry-recompressed", "fuel-blurry-rotated", "fuel-blurry-photo"])("%s looks like the original bill", (name) => {
    expect(minRotatedDistance(readings["fuel-blurry"]!.dhash!, readings[name]!.dhash!)).toBeLessThanOrEqual(VISUAL_MATCH_MAX_DISTANCE);
  });
});

describe("duplicate classification", () => {
  it("an identical file is exact", () => {
    expect(classify(cand("fuel-blurry-copy"), cand("fuel-blurry"))?.level).toBe("exact");
  });

  it.each(["fuel-blurry-crop", "fuel-blurry-recompressed", "fuel-blurry-rotated", "fuel-blurry-photo"])("%s is at least likely", (name) => {
    expect(["exact", "likely"]).toContain(classify(cand(name), cand("fuel-blurry"))?.level);
  });

  it("different receipts are never likely or exact duplicates, even from the same template", () => {
    const distinct = Object.keys(readings).filter((n) => !n.startsWith("fuel-blurry-"));
    const strong: string[] = [];
    for (const a of distinct) for (const b of distinct) {
      if (a >= b) continue;
      const level = classify(cand(a), cand(b))?.level;
      if (level === "exact" || level === "likely") strong.push(`${a} ~ ${b}: ${level}`);
    }
    expect(strong).toEqual([]);
  });
});
