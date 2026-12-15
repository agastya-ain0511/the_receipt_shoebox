import { defineAgent } from "eve";

export default defineAgent({
  description:
    "Reads one receipt image and returns strict JSON with a confidence for every field. Called only by the read_receipt tool.",
  model: "anthropic/claude-sonnet-5.5",
  // Set explicitly so builds don't need to fetch the AI Gateway model catalog.
  modelContextWindowTokens: 200_000,
  // Hidden from the root model; read_receipt reaches it with ctx.agent("receipt-reader").
  tool: false,
  // A reader needs no shell, files or web.
  defaultTools: false,
});
