// Reads a receipt photo the employee sent. The photo arrives as a file in the
// session sandbox (eve copies attachments to /workspace/.eve/attachments/...).
// A step reads its bytes, fingerprints it for duplicate detection and stores
// it; then the receipt-reader subagent reads it and returns strict JSON with a
// confidence for every field. eve only lets a parent send a subagent text or
// HTTPS URLs, so the subagent gets the image id and loads the image itself.
import { defineWorkflowTool, type WorkflowStepToolContext } from "eve/tools";
import { z } from "zod";
import { dhashRotations, sha256Hex, sniffMediaType } from "../lib/hash";
import { resolvePerson, type PrincipalLike } from "../lib/identity";
import { ReceiptReadingSchema, type ReceiptReadingParsed } from "../lib/receipt-schema";
import { getStore } from "../lib/store";
import type { ReceiptReading } from "../lib/types";

export default defineWorkflowTool({
  description:
    "Read a receipt photo the employee attached. Pass the attachment's sandbox path exactly as it appears in the message (for example /workspace/.eve/attachments/<hash>/photo.jpg). Returns an imageId and the reading: vendor, date, total, GST, line items, receipt type and language, each with a confidence. Ambiguous values come back as candidates. Always use this; never read amounts off the photo yourself.",
  inputSchema: z.object({ attachmentPath: z.string().min(1) }),
  label: { start: () => "Read the receipt" },
  async execute({ attachmentPath }, ctx) {
    "use workflow";
    const stored = await fingerprintAttachment(attachmentPath, ctx);
    if (!stored.ok) return { ok: false, reason: stored.reason };
    if (stored.reading) return { ok: true, imageId: stored.imageId, reading: stored.reading, note: "This image was read before." };

    const reader = ctx.agent("receipt-reader");
    const response = await reader.send(
      `Read the receipt image with id ${stored.imageId}. Load it with load_receipt_image, then return the reading as structured output.`,
      { outputSchema: ReceiptReadingSchema, signal: ctx.abortSignal },
    );
    const result = await response.result();
    if (result.status !== "completed" || !result.data) {
      return { ok: false, imageId: stored.imageId, reason: result.error?.message ?? "The receipt reader didn't return a reading." };
    }
    return await saveReading(stored.imageId, result.data as ReceiptReadingParsed);
  },
});

async function fingerprintAttachment(path: string, ctx: WorkflowStepToolContext) {
  "use step";
  if (!resolvePerson(ctx.session.auth.current as PrincipalLike | null)) {
    return { ok: false as const, reason: "This account isn't in the HR records, so Hisaab can't read receipts for it." };
  }
  const sandbox = await ctx.getSandbox();
  const bytes = await sandbox.readBinaryFile({ path });
  if (!bytes) return { ok: false as const, reason: `No file at ${path}.` };
  const mediaType = sniffMediaType(bytes);
  if (!mediaType.startsWith("image/")) return { ok: false as const, reason: "That file isn't a JPEG or PNG photo. Please send a photo of the receipt." };
  const sha256 = sha256Hex(bytes);
  const imageId = `img-${sha256.slice(0, 16)}`;
  const store = getStore();
  const existing = store.getReceipt(imageId);
  if (existing?.reading) return { ok: true as const, imageId, reading: existing.reading };
  store.putImage(imageId, bytes, mediaType);
  store.saveReceipt({ imageId, sha256, dhash: await dhashRotations(bytes), mediaType });
  return { ok: true as const, imageId, reading: undefined };
}

async function saveReading(imageId: string, reading: ReceiptReadingParsed) {
  "use step";
  const store = getStore();
  const receipt = store.getReceipt(imageId);
  if (!receipt) return { ok: false as const, imageId, reason: "The stored image went missing." };
  store.saveReceipt({ ...receipt, reading: reading as ReceiptReading });
  store.appendAudit({ type: "receipt.read", actor: "receipt-reader", details: { imageId, receiptType: reading.receiptType.value, totalConfidence: reading.total.confidence } });
  return { ok: true as const, imageId, reading };
}
