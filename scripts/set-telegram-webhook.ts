// Registers Hisaab's Telegram webhook. eve doesn't call setWebhook itself.
//
//   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET_TOKEN=... \
//     npm run set-telegram-webhook -- https://<your-public-url>
//
// Local development: expose `eve dev` (port 2000) with a tunnel first, e.g.
//   cloudflared tunnel --url http://localhost:2000
//   ngrok http 2000
// and pass the tunnel's https URL.
const base = process.argv[2];
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN;

if (!base || !/^https:\/\//.test(base)) {
  console.error("Usage: npm run set-telegram-webhook -- https://<public-url>   (Telegram needs HTTPS)");
  process.exit(1);
}
if (!token || !secret) {
  console.error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET_TOKEN (the same secret eve checks).");
  process.exit(1);
}

const url = `${base.replace(/\/$/, "")}/eve/v1/telegram`;
const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: false }),
});
const body = (await res.json()) as { ok: boolean; description?: string };
if (!body.ok) {
  console.error(`setWebhook failed: ${body.description ?? res.status}`);
  process.exit(1);
}
console.log(`Telegram webhook set to ${url}`);
const info = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`).then((r) => r.json());
console.log(JSON.stringify(info, null, 2));

export {};
