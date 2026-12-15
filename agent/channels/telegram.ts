// Employees reach Hisaab on Telegram. This is eve's built-in Telegram channel
// (see docs/eve-notes.md for why it's used instead of a hand-written one): it
// verifies the X-Telegram-Bot-Api-Secret-Token header against
// TELEGRAM_WEBHOOK_SECRET_TOKEN, downloads the largest photo size with
// getFile, keeps one session per chat, replies with sendMessage and shows
// questions and approvals as inline-keyboard buttons.
//
// Hisaab adds two things in onMessage:
//   - Telegram retries webhooks; a message already seen (same chat and
//     message id) is dropped.
//   - Only people in the HR records get a session. Anyone else gets a polite
//     reply and nothing is processed.
import { defaultTelegramAuth, telegramChannel } from "eve/channels/telegram";
import { personByTelegramId } from "../lib/hr";
import { getStore } from "../lib/store";

export default telegramChannel({
  uploadPolicy: {
    allowedMediaTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
    maxBytes: 10 * 1024 * 1024,
  },
  async onMessage(ctx, message) {
    // Claims are personal: private chats only.
    if (message.chat.type !== "private") return null;
    if (!message.from || message.from.isBot) return null;
    if (!getStore().markDelivery(`telegram:${message.chat.id}:${message.messageId}`)) return null;
    const person = personByTelegramId(message.from.id);
    if (!person) {
      try {
        await ctx.telegram.sendMessage(
          "Namaste! I'm Hisaab, the expense-claim helper. I can't find this Telegram account in the staff records, so I can't open a claim for it. Please ask finance to add you, then send your receipt again.",
        );
      } catch (error) {
        console.warn("[hisaab] couldn't send the unknown-user reply on Telegram", error);
      }
      return null;
    }
    await ctx.telegram.startTyping();
    return { auth: defaultTelegramAuth(message) };
  },
});
