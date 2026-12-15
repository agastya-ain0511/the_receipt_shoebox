// Shared by the eval config and the eval files: registers fixture receipts in
// the store (as if read_receipt had read them) and builds stubs and messages.
import { readFileSync } from "node:fs";
import type { ToolStub } from "eve/evals";
import type { JsonValue } from "eve/events";
import { getStore } from "../agent/lib/store";
import type { ReceiptReading } from "../agent/lib/types";

// eve bundles eval files elsewhere, so paths are taken from the app root (where `eve eval` runs).
const root = `${process.cwd()}/`;
export const readings = JSON.parse(readFileSync(`${root}evals/fixtures/readings.json`, "utf8")) as Record<
  string,
  { file: string; reading: ReceiptReading; sha256: string; dhash: string[] | null }
>;

export const imageIdOf = (fixture: string) => `img-${readings[fixture]!.sha256.slice(0, 16)}`;
const mediaTypeOf = (file: string) => (file.endsWith(".png") ? "image/png" : "image/jpeg");

export function seedReceipts(): void {
  const store = getStore();
  for (const [, r] of Object.entries(readings)) {
    const imageId = `img-${r.sha256.slice(0, 16)}`;
    store.putImage(imageId, readFileSync(`${root}evals/fixtures/receipts/${r.file}`), mediaTypeOf(r.file));
    store.saveReceipt({ imageId, sha256: r.sha256, dhash: r.dhash, mediaType: mediaTypeOf(r.file), reading: r.reading });
  }
}

/** Stubs read_receipt so the conversation evals don't depend on image reading (tested separately in reader.eval.ts). */
export function readerStub(fixture: string): ToolStub {
  return { id: `read-${fixture}`, tool: "read_receipt", outcome: { response: { ok: true, imageId: imageIdOf(fixture), reading: readings[fixture]!.reading } as unknown as JsonValue } };
}

/** A user message with the fixture photo attached, as Telegram would deliver it. */
export function withPhoto(text: string, fixtureFile: string) {
  const bytes = readFileSync(`${root}evals/fixtures/receipts/${fixtureFile}`);
  return [
    { type: "text" as const, text },
    { type: "file" as const, data: `data:${mediaTypeOf(fixtureFile)};base64,${bytes.toString("base64")}`, mediaType: mediaTypeOf(fixtureFile), filename: fixtureFile },
  ];
}

export const actAs = (who: string) => ({ headers: { "x-hisaab-act-as": who } });

export const DECISION_TOOLS = ["approve_claim", "approve_clean_batch", "reject_claim", "mark_paid", "decide_exception"];
