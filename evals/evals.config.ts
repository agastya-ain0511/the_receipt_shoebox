import { rmSync } from "node:fs";
import { defineEvalConfig } from "eve/evals";
import { seedReceipts } from "./seed";

// Run with `npm run eval` (sets HISAAB_DATA_DIR=.data-evals for the agent
// server and this process). setup() starts every run from a fresh ledger
// with the fixture receipts registered, so read_receipt can be stubbed.
export default defineEvalConfig({
  // Judge for tone rubrics. Needs AI_GATEWAY_API_KEY.
  judge: { model: "anthropic/claude-sonnet-5.5" },
  maxConcurrency: 1,
  timeoutMs: 240_000,
  async setup() {
    const dir = process.env.HISAAB_DATA_DIR;
    if (!dir) throw new Error("Run evals with `npm run eval` so HISAAB_DATA_DIR points at a throwaway folder.");
    rmSync(dir, { recursive: true, force: true });
    seedReceipts();
    return { dataDir: dir };
  },
});
