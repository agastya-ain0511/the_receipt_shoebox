// Runs every labelled case through Hisaab's code path (no model): the same
// checks, fixes and lane assignment the tools use. Reports false flags and
// misses, and writes evals/results/routing.json for the README.
import { mkdirSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { addLineItem, recheck, recordNoReceiptTrips, removeLineItem, submitClaim, updateLineItem } from "../agent/lib/claims";
import type { Flag } from "../agent/lib/types";
import { cases, type LabelledCase, type Route } from "../evals/cases";
import { freshStore, person, registerFixture } from "./helpers";

const codes = (flags: Flag[]) => flags.filter((f) => f.severity !== "info").map((f) => f.code);

interface Outcome {
  id: string;
  kind: LabelledCase["kind"];
  expectFlags: string[];
  raised: string[];
  expectRoute: Route;
  route: Route | "not_submitted";
  falseFlag: boolean;
  miss: boolean;
  missing: string[];
  extra: string[];
}

function runCase(c: LabelledCase): Outcome {
  const store = freshStore();
  const emp = person(c.employee);
  let lineId = "";
  let claimId = "";
  let raised: string[] | undefined;
  let removed = false;
  let route: Outcome["route"] = "not_submitted";
  for (const step of c.steps) {
    if (step.op === "add") {
      const { op: _op, fixture, newClaim, ...rest } = step as Record<string, unknown> & { fixture?: string; newClaim?: boolean; category: string };
      const imageId = fixture ? registerFixture(store, fixture) : undefined;
      const r = addLineItem(emp, { ...(rest as { category: string }), imageId, newClaim });
      lineId = r.line.lineId;
      claimId = r.claim.claimId;
      raised ??= codes(r.line.flags);
    } else if (step.op === "trips") {
      const r = recordNoReceiptTrips(emp, { trips: step.trips, employeeNote: step.employeeNote });
      lineId = r.line.lineId;
      claimId = r.claim.claimId;
      raised ??= codes(r.line.flags);
    } else if (step.op === "recheck-seed") {
      const claim = recheck(store.getClaim(step.claimId)!);
      claimId = step.claimId;
      lineId = step.lineId;
      raised ??= codes(claim.lines.find((l) => l.id === lineId)!.flags);
    } else if (step.op === "update") {
      updateLineItem(emp, lineId, step.patch);
    } else if (step.op === "remove") {
      removeLineItem(emp, lineId, step.reason);
      removed = true;
    } else if (step.op === "submit") {
      const r = submitClaim(emp, claimId, { submitAnyway: step.submitAnyway, note: step.note });
      route = r.submitted ? r.lane : "fix_pending";
    }
  }
  if (removed) route = "removed";
  if (route === "not_submitted") {
    const line = store.getClaim(claimId)!.lines.find((l) => l.id === lineId)!;
    if (line.flags.some((f) => f.severity === "fix")) route = "fix_pending";
  }
  const r = raised ?? [];
  const missing = c.expectFlags.filter((f) => !r.includes(f));
  const extra = r.filter((f) => !c.expectFlags.includes(f));
  const falseFlag = c.expectFlags.length === 0 && (r.length > 0 || route !== "clean");
  const miss = missing.length > 0 || (c.expectFlags.length > 0 && route === "clean" && !c.steps.some((s) => s.op === "update"));
  return { id: c.id, kind: c.kind, expectFlags: c.expectFlags, raised: r, expectRoute: c.expectRoute, route, falseFlag, miss, missing, extra };
}

const outcomes: Outcome[] = [];

describe("labelled claims (code path, no model)", () => {
  it.each(cases.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const o = runCase(c);
    outcomes.push(o);
    expect(o.missing, `flags not raised for ${c.id}`).toEqual([]);
    if (c.expectFlags.length === 0) expect(o.raised, `false flags on clean claim ${c.id}`).toEqual([]);
    expect(o.route).toBe(c.expectRoute);
  });
});

afterAll(() => {
  const summary = {
    ranAt: new Date().toISOString(),
    cases: outcomes.length,
    cleanCases: outcomes.filter((o) => o.expectFlags.length === 0).length,
    falseFlags: outcomes.filter((o) => o.falseFlag).length,
    misses: outcomes.filter((o) => o.miss).length,
    routeCorrect: outcomes.filter((o) => o.route === o.expectRoute).length,
    duplicateCases: outcomes.filter((o) => o.expectFlags.includes("DUPLICATE")).length,
    duplicatesCaught: outcomes.filter((o) => o.expectFlags.includes("DUPLICATE") && o.raised.includes("DUPLICATE")).length,
    outcomes,
  };
  mkdirSync(new URL("../evals/results/", import.meta.url), { recursive: true });
  writeFileSync(new URL("../evals/results/routing.json", import.meta.url), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(
    `routing: ${summary.cases} cases, ${summary.routeCorrect} routed as expected, false flags ${summary.falseFlags}, misses ${summary.misses}, duplicates caught ${summary.duplicatesCaught}/${summary.duplicateCases}`,
  );
});
