import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requirePerson } from "../agent/lib/hr";
import { JsonFileStore, useStore } from "../agent/lib/store";
import type { ReceiptReading } from "../agent/lib/types";

export interface FixtureReading {
  file: string;
  reading: ReceiptReading;
  sha256: string;
  dhash: string[] | null;
}

export const readings: Record<string, FixtureReading> = JSON.parse(readFileSync(new URL("../evals/fixtures/readings.json", import.meta.url), "utf8"));

/** A fresh JSON store in a temp folder, seeded with the past claims. */
export function freshStore(): JsonFileStore {
  const store = new JsonFileStore(mkdtempSync(join(tmpdir(), "hisaab-test-")));
  useStore(store);
  return store;
}

/** Registers a fixture as if read_receipt had read it (the stubbed reader output), and returns its imageId. */
export function registerFixture(store: JsonFileStore, name: string): string {
  const r = readings[name];
  if (!r) throw new Error(`No fixture ${name}`);
  const imageId = `img-${r.sha256.slice(0, 16)}`;
  store.saveReceipt({ imageId, sha256: r.sha256, dhash: r.dhash, mediaType: r.file.endsWith(".png") ? "image/png" : "image/jpeg", reading: r.reading });
  return imageId;
}

export const person = requirePerson;

/** A principal as the dev channel would produce it. */
export const devPrincipal = (id: string) => ({ authenticator: "hisaab-dev", principalId: `dev:${id}`, principalType: "user", attributes: {} });
