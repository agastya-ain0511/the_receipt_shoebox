// A small terminal chat for trying Hisaab locally, with receipt photos.
// (eve's own REPL has no way to attach a photo.) Talks to a running `eve dev`.
//
//   npm run dev                       # in one terminal (needs AI_GATEWAY_API_KEY in .env.local)
//   npm run chat -- --as rakesh       # in another
//
// In the chat:
//   just type                         send a message as the current person
//   /photo <path> [caption]           send a receipt photo, e.g. /photo evals/fixtures/receipts/hotel-amritsar.png Hotel Amritsar
//   /as <person>                      switch person in the same conversation (like someone else in a Slack thread)
//   /new                              start a new conversation
//   /exit                             quit
// When Hisaab shows buttons (a question or an Approve/Deny), type the number, or type text for a free-text answer.
//
// People: manpreet, rakesh, simran, ajay, neeraj (employees), gurpreet (manager), harpreet (finance).
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Client } from "eve/client";
import { parsePhoto } from "./chat-parse";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
let person = flag("as", "rakesh");
const baseUrl = flag("url", "http://127.0.0.1:2000");

const client = new Client({ baseUrl });
const headers = () => ({ "x-hisaab-act-as": person });

type Session = Awaited<ReturnType<typeof client.sessions.create>>["session"];
type Result = Awaited<ReturnType<Awaited<ReturnType<Session["send"]>>["result"]>>;
type Pending = Result["interactions"][number];

let session: Session = (await client.sessions.create({ headers: headers() })).session;
let pending: Pending[] = [];

function photoMessage(path: string, caption: string) {
  if (/\.(heic|heif)$/i.test(path)) {
    throw new Error(`HEIC photos aren't supported. Convert it first: sips -s format jpeg "${path}" --out receipt.jpg`);
  }
  const bytes = readFileSync(path);
  const mediaType = /\.png$/i.test(path) ? "image/png" : /\.webp$/i.test(path) ? "image/webp" : "image/jpeg";
  return [
    { type: "text" as const, text: caption || "Here's a receipt." },
    { type: "file" as const, data: `data:${mediaType};base64,${bytes.toString("base64")}`, mediaType, filename: path.split("/").pop() },
  ];
}

async function show(response: Awaited<ReturnType<Session["send"]>>) {
  for await (const event of response.stream()) {
    if (event.type === "call.requested") {
      const cap = (event.data as { capability?: { name?: string; label?: string; hidden?: boolean } }).capability;
      if (cap && !cap.hidden) console.log(`  · ${cap.label ?? cap.name}`);
    }
  }
  const result = await response.result();
  if (result.reply) console.log(`\nHisaab: ${result.reply}\n`);
  if (result.status === "failed") console.log(`(turn failed: ${result.error?.message})\n`);
  pending = result.interactions.filter((i) => i.status === "open");
  for (const p of pending.slice(0, 1)) {
    console.log(`[${p.request.kind}] ${p.request.title ? `${p.request.title}: ` : ""}${p.request.prompt}`);
    p.request.options?.forEach((o, n) => console.log(`   ${n + 1}. ${o.label}`));
    console.log(p.request.options?.length ? "   (type a number)" : "   (type your answer)");
  }
}

console.log(`Hisaab chat at ${baseUrl}. You are ${person}. /photo <path> [caption], /as <person>, /new, /exit\n`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
let closed = false;
rl.on("close", () => (closed = true));
const prompt = () => {
  if (!closed) rl.prompt();
};
rl.setPrompt(`${person}> `);
prompt();
for await (const raw of rl) {
  const line = raw.trim();
  if (line === "/exit") break;
  if (!line) {
    prompt();
    continue;
  }
  try {
    if (line === "/new") {
      session = (await client.sessions.create({ headers: headers() })).session;
      pending = [];
      console.log("(new conversation)\n");
      prompt();
      continue;
    }
    if (line.startsWith("/as ")) {
      person = line.slice(4).trim();
      console.log(`(you are now ${person}, same conversation)\n`);
      if (!closed) rl.setPrompt(`${person}> `);
      prompt();
      continue;
    }
    if (line.startsWith("/photo ")) {
      const { path, caption } = parsePhoto(line.slice(7));
      await show(await session.send(photoMessage(path, caption), { headers: headers() }));
    } else if (pending[0]) {
      const open = pending[0];
      const n = Number(line);
      const option = open.request.options?.[n - 1];
      const answer = option ? { interactionId: open.interactionId, optionId: option.id } : { interactionId: open.interactionId, text: line };
      await show(await session.respond([answer], { headers: headers() }));
    } else {
      await show(await session.send(line, { headers: headers() }));
    }
  } catch (error) {
    console.log(`(error: ${(error as Error).message})\n`);
  }
  prompt();
}
if (!closed) rl.close();
