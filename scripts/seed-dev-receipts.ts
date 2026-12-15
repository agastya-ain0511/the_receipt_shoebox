// Registers the fixture receipts in the local store as if read_receipt had
// read them, using the reader output recorded in evals/fixtures/readings.json.
// For wiring checks and demos without a model key: add_line_item can then be
// called with imageId img-<first 16 of sha256>.
//
//   HISAAB_DATA_DIR=.data npx tsx scripts/seed-dev-receipts.ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getStore } from "../agent/lib/store";
import type { ReceiptReading } from "../agent/lib/types";

const root = fileURLToPath(new URL("..", import.meta.url));
const readings = JSON.parse(readFileSync(`${root}evals/fixtures/readings.json`, "utf8")) as Record<string, { file: string; reading: ReceiptReading; sha256: string; dhash: string[] | null }>;
const store = getStore();
for (const [name, r] of Object.entries(readings)) {
  const imageId = `img-${r.sha256.slice(0, 16)}`;
  const mediaType = r.file.endsWith(".png") ? "image/png" : "image/jpeg";
  store.putImage(imageId, readFileSync(`${root}evals/fixtures/receipts/${r.file}`), mediaType);
  store.saveReceipt({ imageId, sha256: r.sha256, dhash: r.dhash, mediaType, reading: r.reading });
  console.log(`${name.padEnd(28)} ${imageId}`);
}
