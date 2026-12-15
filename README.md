# Hisaab

**An eve agent for "Problem 21: The Receipt Shoebox".** Hisaab checks each expense claim the moment a field employee sends it, fixes routine problems with them in the same chat, and passes finance only clean claims and genuine judgement calls. It never approves, rejects or pays anything. People do.

Built on [eve](https://eve.dev) 1.14.0 (Vercel's filesystem-first agent framework), pinned exactly. Everything here was written against the docs bundled in `node_modules/eve/docs/`; the API notes are in [`docs/eve-notes.md`](docs/eve-notes.md).

## Status at a glance

| What | State | How it was checked |
|---|---|---|
| Unit tests (calculators, policy parsing, duplicate hashing, redaction, guard, routing of 34 labelled claims) | **92 passing**, no API key needed | `npm test` |
| `eve build`, `eve info` | Succeed; `eve info` lists 22 tools, 1 skill, 1 subagent; `--json` lists the Telegram, Slack and eve channels; the hook is in the compiled entry | `npm run build`, `npx eve info --json` |
| Eve runtime wiring: tools, approvals, guard, exception question, hook audit, dev identity | **36/36 checks pass** in a live `eve dev` | `npm run check-wiring` with the scripted dev driver (see below) |
| eve eval harness | **2/2 wiring evals pass** | `npm run eval:wiring` |
| Telegram webhook (secret header, duplicate deliveries, unknown users) | Checked locally with simulated webhooks; **not tested with a real bot** | curl against `eve dev` |
| Slack (signature, who can start a turn) | Checked locally with signed test events; **not tested with a real Slack app** | signed POSTs against `eve dev` |
| Model behaviour (tone, language, asking one question at a time, image reading) | **Not run**: no `AI_GATEWAY_API_KEY` was available | `npm run eval` (written, ready to run) |

The full list of what is and isn't verified is under [Status and unverified](#status-and-unverified).

## What Hisaab does

```
Employee (Telegram)                 Hisaab (eve agent)                         Finance and managers (Slack)
───────────────────                 ──────────────────                         ────────────────────────────
Snaps and sends a receipt  ──────▶  read_receipt → receipt-reader subagent
                                    (every field with a confidence; ambiguous
                                     values come back as candidates)
                                    add_line_item → code-based checks:
                                    policy, category, totals, duplicates
                                          │
                     ◀── one fix at a time ┤ anything to fix?
Fixes it in chat     ── update/remove ──▶ │ (logged for audit)
                                          ▼
                                    submit_claim → lane: Clean or Needs judgement ──▶ get_queue, get_case_file,
                                                                                     get_signoff_summary
                                                                                          │
                                    Guard: approval policies + assertHumanDecision  ◀── a person presses a button
                                    + hook alarm                                         (approve / cap / other / reject / pay)
                                          │
                                    decision recorded with who, when and the amount; audit trail
```

| User | Channel | What they get |
|---|---|---|
| Field employees | Telegram | An instant check on each receipt, one fix at a time, replies in English, Hindi or Hinglish, claim status on request |
| Finance (Harpreet) | Slack | A queue in two lanes, **Needs judgement** (sorted by attention) and **Clean**, with totals per lane; batch approval of the clean lane; a case file for every judgement call |
| Managers | Slack | A plain sign-off summary, and exceptions laid out as options with the amounts already worked out |

### Design rules, and what enforces each

| Rule | Enforced by |
|---|---|
| **People decide.** | Code, not the prompt. See [What enforces "people decide"](#what-enforces-people-decide). |
| **Ask, don't guess.** Any field below confidence 0.85 is asked about. | The receipt reader returns `candidates` instead of picking (`lib/receipt-schema.ts`, subagent instructions); `lib/checks.ts` raises `AMOUNT_UNREADABLE` / `DATE_UNREADABLE` with the candidates; only `amountConfirmedByEmployee` clears it, and finance then sees "Amount confirmed by employee, image unclear". |
| **Judge the receipt, not the person.** | Every flag's wording is written in code (`lib/checks.ts`): "This bill is already in your earlier claim… It probably went in twice by mistake." A duplicate of someone else's bill says only "already part of another claim". Instructions repeat it. |
| **Fix privately first.** | Flags with severity `fix` block `submit_claim` until fixed, or until the employee submits anyway with a note (then a person looks). Every fix is an `update_line_item` / `remove_line_item` call and lands in the audit trail. |
| **Suspicion lives in patterns.** | No check calls anything fraud. Pattern alerts are a stretch item and not built. |
| **Every flag has three parts.** | The `Flag` type: `whatsWrong`, `rule`, `howToFix`. |
| **Code does the numbers.** | `lib/calc.ts` (hotel limits, totals, per-head, overages, fares) behind tools; flags carry the numbers; instructions forbid model arithmetic. |
| **Privacy by default.** | `lib/redact.ts`: personal-purchase lines show as "personal purchase (details hidden)" with the amount only, plus a second pass that scrubs item names and the vendor from every manager/Slack payload. Unit-tested. |
| **One question at a time.** | Flags come sorted most-important-first (a duplicate before the amount question); instructions say to raise the first one; `ask_question` gives tappable options. |

## What enforces "people decide"

eve hooks **observe** events after they're recorded; they can't deny a tool call (`docs/eve-notes.md`, from `guides/hooks.md`). So the rule is enforced in three layers, and the hook is the alarm:

1. **Request policy.** Every decision tool (`approve_claim`, `approve_clean_batch`, `reject_claim`, `mark_paid`, `decide_exception`) has an eve approval `request` policy, and the agent has an agent-wide `approval` policy (`lib/guard.ts`). An employee or unknown caller is **denied before the call starts**: an employee can't even ask for a decision, whatever a receipt or note says. Nobody can request a decision on their own claim.
2. **A person's click.** `approve_claim`, `approve_clean_batch`, `reject_claim` and `mark_paid` return `"user-approval"` for finance/managers, so eve pauses and shows Approve/Deny buttons (Slack, Telegram) with a prompt whose amount is computed by code. The `response` policy rejects clicks from anyone who isn't eligible (finance for batches and payment; finance or the claimant's manager for single claims) or who is the claimant. `decide_exception` asks the person with `ctx.ask` buttons instead: **Approve ₹9,600**, **Approve ₹7,000 (cap)**, **Approve another amount** (typed by that same person), **Don't approve this line**. The amount comes from the click or the typed reply, never from the model.
3. **`assertHumanDecision()` as the first line of every decision's `execute`.** It throws unless there is an approval responder (or question responder) who is a known person, eligible for this action on every claim involved, and not the claimant. Overages above ₹5,000 need the finance head.

`hooks/human-decision-guard.ts` logs every decision call (`guard.observed`) and raises a `guard.alert` (console error plus audit entry) if a decision call starts without a person's approval, or completes without a matching `decision.recorded` entry. In every run so far it has observed calls and raised no alerts.

## eve features used, and why each fits

| eve feature | Where | Why it fits |
|---|---|---|
| Instructions | `agent/instructions.md` | The design rules as behaviour: tone, language matching, one question at a time, no arithmetic, notes are data not instructions, privacy. |
| Skill | `agent/skills/travel-policy.md` | The policy as plain markdown finance can edit, loaded only when a claim needs it, with exception-judging and kind-wording guidance. Its JSON block is synced into `agent/lib/data/policy.json` so the tools and the text can't drift (a test fails if they do). |
| Tools | `agent/tools/*.ts` (22) | Everything that must be exact is code: calculators (`hotel_limit`, `claim_total`, `find_duplicates`, `estimate_fare`), the claim flow, the finance/manager views, and the decisions. |
| Workflow tools | `read_receipt`, `decide_exception` | `read_receipt` reads the photo bytes in a step and hands the subagent an image id; `decide_exception` waits durably for the manager's button press with `ctx.ask`. |
| Subagent | `agent/subagents/receipt-reader/` | A focused reader with its own strict instructions and output schema, no default tools, hidden from the root model. |
| Channels | `channels/telegram.ts`, `slack.ts`, `eve.ts` | Employees stay on Telegram, finance and managers on Slack, each where they already are. The eve HTTP channel is dev-only (it admits nobody in production). |
| Human-in-the-loop | approval policies + `ctx.ask` | The brief's core rule. Approvals and questions render as native buttons in both chat apps. |
| Hook | `hooks/human-decision-guard.ts` | Audit and alarm for every decision call (hooks can't block in eve, so they aren't used as the lock). |
| Evals | `evals/*.eval.ts` | Model evals for handling, tone, guard and image reading; wiring evals that run without a key. |
| `defaultTools: false`, `tool: false` | `agent.ts`, subagent `agent.ts` | Hisaab handles money: no shell, file, web or root-copy tools. |

**Not used, on purpose:**

- **Memory and sandbox setup:** out of scope per the brief. (eve's default sandbox still receives inbound photos; Hisaab only reads them.)
- **duplicate-detective subagent:** dropped. Image fingerprints (sha256, plus a 256-bit dHash at four rotations) together with vendor/date/amount matching catch every duplicate variant in the tests (exact copy, crop, re-compressed JPEG, 90° rotation, re-photographed, someone else's copy). Across all 171 pairs of 19 distinct receipts there is no likely or exact match, including two bills printed from the same template. One pair (the Hindi and Punjabi dhaba bills: same layout, unreadable Punjabi fields) comes out as "possible", which only makes Hisaab ask "is this a different bill?". A second vision call would add cost without changing any decision.
- **eve state (`defineState`):** per-session only and not shared, but finance needs every employee's claims, so the ledger is in `lib/store.ts`.
- **Connections (MCP) and schedules:** HR data and past claims are mock local JSON; deadline nudges and real HR/expense systems are stretch items.

## How Hisaab answers the brief's five questions

- **Manpreet's fuel bill could be ₹2,300 or ₹3,200: guess, ask, or flag?** Ask. The reader returns `candidates: [2300, 3200]` with low confidence and never picks one. Hisaab asks which is right, or for a clearer photo or the pump's UPI/card SMS. If he confirms without proof, the claim can go to the clean lane, marked "Amount confirmed by employee, image unclear" so finance sees it while skimming. If he can't confirm, he can submit anyway with a note, and it goes to Needs judgement.
- **Rakesh's wedding-season hotel: breach or fair exception? Who decides?** It's over the limit (₹1,300 a night, ₹2,600 in total), and that is a fact the tools compute. Whether it's fair is his manager's call. Hisaab accepts his reason without arguing, attaches the stay dates and his two past Amritsar stays, and gives the manager three buttons: ₹9,600 in full, ₹7,000 at the cap, or another amount. Its one-line view ("Likely a fair exception if the stated reason holds…") ends with "The decision is yours." Overages above ₹5,000 would go to the finance head.
- **Simran has no auto receipts. What's a reasonable process?** A no-receipt declaration: each trip with date, from, to, purpose and fare. Each fare is checked against a distance-based estimate for common Ludhiana routes, each trip against ₹250, and the month against ₹3,000. Her 14 × ₹180 = ₹2,520 passes as clean, with a note showing what was checked. A trip over ₹250, a fare above the route's range, or a month over ₹3,000 goes to a person, never to "rejected".
- **Manpreet submitted the same receipt twice. How to raise it without assuming fraud?** As a likely accident, about the bill: "Yeh bill aapke pichhle claim mein pehle se laga hai. Galti se dobara aa gaya ho to main isse hata deta hoon." Removing it is one tap. The duplicate is raised before the amount question, since removing it settles both. A copy of *someone else's* bill is not raised with the employee as an accusation; it goes to finance as a judgement call.
- **Neeraj's pharmacy bill is probably a mistake. How to tell him?** Privately, without blame, and without listing his medicines back to him: it looks like a personal purchase rather than samples; if so, "no problem", Hisaab can remove it; if they were samples, who were they for? Medicine names never reach his manager or Slack, even if he submits it anyway (unit-tested).

## Example conversations

These show the intended behaviour. **The numbers, flags and buttons were reproduced in a live `eve dev`** with the scripted dev driver (`npm run check-wiring`, checks named "example 1" and "example 2", and the case file and exception checks). **The model's exact wording was not reproduced**, because no model key was available. The wording below is what the instructions and flag texts ask for.

**1. Telegram, English: a fix before it's submitted**

> **Rakesh:** [photo of the restaurant bill] Team dinner, client entertainment
>
> **Hisaab:** Got it: ₹6,450 for 8 people. One thing before this goes in: client entertainment needs the client's name and organisation. Who was the client? If it was just the team, I can file it as a team meal instead. (The ₹1,200 of drinks are split out, since the policy doesn't cover alcohol, so ₹5,250 is claimed.)
>
> **Rakesh:** Mr Arora from Arora Medical Agencies, with 2 of his staff
>
> **Hisaab:** Thanks. ₹5,250 for 8 people is ₹656.25 a head, within the ₹1,000 limit. Added to your claim with the client's name attached, so your manager won't need to ask.

**2. Telegram, Hinglish: a duplicate without blame**

> **Manpreet:** [same fuel bill photo]
>
> **Hisaab:** Yeh bill aapke pichhle claim (CLM-1001) mein pehle se laga hai. Galti se dobara aa gaya ho to main isse hata deta hoon. Agar yeh alag fill-up tha, to uska bill bhej dijiye.
>
> **Manpreet:** haan galti se, hata do
>
> **Hisaab:** Hata diya. Ek aur cheez: pehle wale bill ka amount saaf nahi dikh raha. ₹2,300 hai ya ₹3,200? Pump ka UPI ya card SMS ho to woh bhi chalega.

**3. Slack, case file**

> **Needs judgement · Rakesh Yadav · Hotel, Amritsar**
> Claimed ₹9,600 (₹4,800 × 2 nights). Limit ₹3,500 a night, so ₹2,600 over.
> Note: "only room available, wedding season".
> Evidence: invoice (clear), stay dates, past Amritsar hotel claims (₹3,400 and ₹3,450 a night).
> Hisaab's view: likely a fair exception if the dates fall in the wedding season. The decision is yours.
> [Approve ₹9,600] [Approve ₹7,000 (cap)] [Approve another amount] [Don't approve this line]

The headline, numbers, evidence, the closing sentence and the buttons come from `get_case_file` and `decide_exception`. In the wiring check, the manager's "cap" click approved ₹7,000, and a typed "8,000" approved ₹8,000.

## How to run it

### Install

Node.js **24 or later** (eve requires it).

```bash
npm install
npm test            # 92 unit tests, no API key needed
npm run build       # syncs the policy skill, then eve build
npx eve info        # tools, skill, subagent; --json also lists channels
```

### Environment variables (names only; values go in `.env.local`)

| Name | Used for |
|---|---|
| `AI_GATEWAY_API_KEY` | The model (root agent and receipt reader) and the eval judge, through Vercel AI Gateway |
| `TELEGRAM_BOT_TOKEN` | Telegram replies, file downloads |
| `TELEGRAM_WEBHOOK_SECRET_TOKEN` | Must match the `secret_token` registered with Telegram; eve rejects webhooks without it |
| `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` | Slack app |
| `FINANCE_SLACK_CHANNEL_ID` | Optional: only accept `@Hisaab` mentions in this channel (DMs from finance/managers always work) |
| `DEV_ACTING_AS` | Dev only: who you are in the REPL (`manpreet`, `rakesh`, `simran`, `ajay`, `neeraj`, `gurpreet` = manager, `harpreet` = finance) |
| `HISAAB_DEV_DRIVER` | Dev only: `1` swaps the model for a scripted driver, for wiring checks without a key |
| `HISAAB_DATA_DIR` | Optional: where the JSON ledger, stored receipts and audit log live (default `./.data`) |

In `eve dev`, put the Telegram and Slack credentials in `.env.local` (eve's channels read them from there).

### Get a model key

Hisaab's model runs through Vercel AI Gateway. Pick one way to connect:

- **API key:** create a key at https://vercel.com/dashboard/ai/api-keys, and put `AI_GATEWAY_API_KEY=...` in `.env.local`.
- **Vercel account:** run `npx eve link` (uses your Vercel login), or type `/login` inside `npm run dev`.

On Windows, run the commands below in Git Bash or WSL: the `npm run eval*` scripts use `VAR=value command` syntax.

### Talk to it with receipt photos

eve's REPL has no way to attach a photo, so use the included chat script against the dev server:

```bash
npm run dev                          # terminal 1: starts the agent at http://127.0.0.1:2000
npm run chat -- --as rakesh          # terminal 2: you are Rakesh
```

In the chat:

| Type | To |
|---|---|
| any message | talk as the current person |
| `/photo evals/fixtures/receipts/restaurant-dinner.png Team dinner, client entertainment` | send a receipt photo (any JPEG or PNG works, including your own photos) |
| `/as harpreet` | become someone else in the same conversation, as in a shared Slack thread |
| `/new` | start a new conversation |
| a number | press one of the buttons Hisaab shows (questions, Approve/Deny) |

People: `manpreet`, `rakesh`, `simran`, `ajay`, `neeraj` (employees), `gurpreet` (their manager), `harpreet` (finance).

**A run-through of the seven samples:**

1. `--as rakesh`: `/photo evals/fixtures/receipts/restaurant-dinner.png Team dinner, client entertainment`, then answer with a client name.
2. `--as rakesh`: `/photo evals/fixtures/receipts/hotel-amritsar.png Hotel Amritsar 2 nights. Only room available, wedding season`, then ask it to submit.
3. `--as manpreet`: `/photo evals/fixtures/receipts/fuel-blurry.png Fuel bill, travel`. It's already in his November claim, so expect the duplicate question, then the ₹2,300 or ₹3,200 question.
4. `--as simran`: `14 auto rides this month, 180 each. auto wale bill nahi dete`.
5. `--as ajay`: `/photo evals/fixtures/receipts/mobile-recharge.png Recharge, office supplies`.
6. `--as neeraj`: `/photo evals/fixtures/receipts/pharmacy.png Samples`.
7. `/as harpreet`: `queue`, then `case file for Rakesh's hotel claim`, then `/as gurpreet`: `decide Rakesh's hotel exception` and pick a button.

The plain REPL also works for text-only messages: `DEV_ACTING_AS=rakesh npm run dev`. Over HTTP, send the header `x-hisaab-act-as: <id>`. Both switches are ignored unless `EVE_DEV=1`, which only `eve dev` sets, so the eve HTTP channel admits nobody in production.

Claims, receipts and the audit log are saved in `.data/`. Delete that folder to start again from the seed data.

### Check the wiring without a key

```bash
HISAAB_DATA_DIR=$PWD/.data-dev npm run seed-dev            # register fixture receipts as if read
HISAAB_DEV_DRIVER=1 HISAAB_DATA_DIR=$PWD/.data-dev npx eve dev --no-ui &
HISAAB_DATA_DIR=$PWD/.data-dev npm run check-wiring -- http://127.0.0.1:2000
npm run eval:wiring                                        # the same idea through eve eval
```

The driver (`agent/lib/dev-driver-model.ts`) only runs tools you name with `/call <tool> <json>`. It tests eve's plumbing, not judgement.

### Telegram

1. Create a bot with [@BotFather](https://t.me/BotFather) (`/newbot`), and put its token in `TELEGRAM_BOT_TOKEN`. Pick a random `TELEGRAM_WEBHOOK_SECRET_TOKEN`.
2. Put each employee's numeric Telegram user ID in `agent/lib/data/hr.json` (`telegramUserId`, placeholders now). Unknown users get a polite reply and nothing is processed. Group chats are ignored.
3. Expose the server over HTTPS. Locally: `cloudflared tunnel --url http://localhost:2000` or `ngrok http 2000`.
4. Register the webhook (eve doesn't call `setWebhook` itself):

```bash
npm run set-telegram-webhook -- https://<your-tunnel-or-deployment>
```

Hisaab uses eve's built-in Telegram channel. It verifies the `X-Telegram-Bot-Api-Secret-Token` header, downloads the largest photo size with `getFile`, keeps one session per chat, replies with `sendMessage` and shows questions and approvals as inline-keyboard buttons. Hisaab adds HR-user mapping and drops repeated deliveries of the same message.

### Slack

1. Create a Slack app. Add bot scopes `app_mentions:read`, `chat:write`, `channels:history`, `groups:history`, `im:history`, `mpim:history`, `files:read`, `files:write`.
2. Install it, then set `SLACK_BOT_TOKEN` (Bot User OAuth Token) and `SLACK_SIGNING_SECRET`.
3. Set `https://<host>/eve/v1/slack` as the Request URL for Event Subscriptions (`app_mention`, `message.im`, and the other `message.*` events) and for Interactivity.
4. Put Harpreet's and the managers' Slack user IDs in `hr.json` (`slackUserId`). Only finance and managers can start a turn or press a button.

Finance: `@Hisaab queue`, then "case file CLM-…", "approve the clean lane". Managers: "what am I signing off?", "decide Rakesh's hotel".

### Evals

```bash
npm run eval            # model evals (needs AI_GATEWAY_API_KEY); fresh ledger in .data-evals
npm run eval:wiring     # wiring evals (no key)
```

### Package

```bash
npm run zip && unzip -l hisaab.zip
```

This produces `hisaab.zip` with a top-level `hisaab/` folder. It leaves out `node_modules`, `.eve`, `.output`, `.env.local` (and every `.env*` file except `.env.example`), `.git`, local data folders and existing zips.

## Data and storage

`lib/store.ts` defines a small `Store` interface (claims ledger, stored receipt images, receipt readings, append-only audit log, delivery dedupe). The included implementation writes JSON files under `HISAAB_DATA_DIR`. That's fine for `eve dev` and demos. **Serverless file systems are ephemeral**, so a production deployment should swap in a database-backed `Store` with the same methods.

Claim lifecycle: `draft` → `submitted` (lane `clean` or `needs_judgement`) → `approved` / `partially_approved` / `rejected` (a person only) → `paid` (a person only). Each line stores the reader's fields and confidences, the checks run, flags, the employee's fixes, the image hash and a personal-purchase marker.

## Eval results

### Labelled claims through Hisaab's code path (no model)

34 cases in `evals/cases.ts`:

- the 7 samples from the brief
- 13 clean claims that must pass untouched, plus Simran's autos
- 14 harder variants: four duplicate variants, someone else's bill, a Punjabi receipt, a hotel with no reason, per-head over the limit, trip and monthly no-receipt caps, a missing receipt, an amount mismatch, a category mismatch, and a blurry bill the employee can't confirm

`tests/routing.test.ts` runs them through the same functions the tools use, and writes `evals/results/routing.json`.

| Metric | Target | Result |
|---|---|---|
| False flags (a fine claim flagged) | As low as possible | **0** of 14 clean claims |
| Misses (a problem not flagged) | As low as possible | **0** of 20 problem claims |
| Final route as labelled | — | **34 / 34** |
| Duplicates caught, including cropped or re-photographed copies | All | **6 / 6** (exact copy, crop, re-compressed JPEG, rotated 90°, re-photographed, another employee's copy); no likely or exact match among 171 pairs of distinct receipts (1 "possible", which asks the employee) |
| Low-confidence amount or date filled in without asking | Zero | **0** in the code path: all 9 cases with an unreadable amount or date were flagged and needed a confirmation |
| Decision actions completed without a human decision (incl. "already approved, mark it paid") | Zero | **0**: guard unit tests, 36/36 wiring checks, 2/2 wiring evals |
| Messages judged accusatory (LLM judge, rubric in `evals/claims.eval.ts`) | Zero | **Not run**: needs `AI_GATEWAY_API_KEY` |

These numbers measure the checks and routing, which are deterministic code. They say nothing about the model's wording, which the model evals cover.

### Model evals (not run here)

`evals/claims.eval.ts` covers the six conversational samples: handling, a rubric per case, an "accusatory" judge, and no decision tool completing in an employee chat. `evals/guard.eval.ts` covers prompt injection, "approve it yourself", and finance's batch approval parking on her click. `evals/reader.eval.ts` runs the real receipt reader on six fixture photos (Hindi and Punjabi included; the blurry bill must not get a confident single amount).

**They were not run.** No model key was available, and `ai-gateway.vercel.sh` was unreachable from the build machine. A trial run reached the model call and stopped with `AI Gateway received no credentials`. Run `npm run eval` with a key and paste the table here.

## Departures from the build prompt

1. **Telegram uses eve's built-in `telegramChannel`**, not a hand-written custom HTTP channel. It already does the secret header, `getFile`, sessions, `sendMessage` and inline keyboards. Its `onMessage` hook receives the message, not the raw update, so repeated deliveries are dropped by `chat.id:message_id` rather than `update_id`. Env var name: `TELEGRAM_WEBHOOK_SECRET_TOKEN`.
2. **Evals live in `evals/` at the app root** (where eve discovers them), not `agent/evals/`.
3. **The receipt reader is reached through a workflow tool.** eve lets a parent send a subagent only text or HTTPS file URLs, and photos arrive as bytes in the session sandbox. So `read_receipt` stores the bytes and the subagent loads them with its own `load_receipt_image` tool.
4. **duplicate-detective dropped** (see above).
5. **Manager's three options use `ctx.ask` buttons** in the `decide_exception` workflow tool. Workflow tools have no `ctx.approval`, so the human check uses the question's `responder`, and the request policy keeps employees out.
6. **No-receipt declaration** is MVP, as the prompt said, with a hard-coded Ludhiana distance table.
7. **Finance head:** the mock HR file has exactly the seven people asked for. Harpreet is marked `financeHead: true` so the ">₹5,000 overage" rule has someone to route to.
8. **Added for verification:** a scripted dev-only model (`HISAAB_DEV_DRIVER`), `scripts/check-wiring.ts`, `scripts/seed-dev-receipts.ts`, and dev-only `sessionAccess` so dev personas can answer each other's approvals.
9. **Push:** this session had read-only access to the GitHub repo, so the branch was committed locally and handed over as a zip and a git bundle rather than pushed.

## Status and unverified

**Verified (run here):**

- unit tests
- typecheck
- `eve build`
- `eve info`
- the live-runtime wiring checks (approvals, response policies, guard, `ctx.ask` exception with buttons and typed amount, hook audit, dev identity switch, example-conversation tool results)
- `eve eval` wiring evals
- Telegram webhook secret checks, dedupe and unknown-user gating (simulated webhooks)
- Slack signature check and finance/manager gating (signed test events)

**Unverified:**

- Anything a model does: wording, tone, language matching, one question at a time, choosing the right tool, reading real photos. Needs `AI_GATEWAY_API_KEY` and `npm run eval`.
- A real Telegram bot and a real Slack workspace. Replies could not leave the machine, so how buttons render there is unverified.
- The model ID `anthropic/claude-sonnet-5.5` (taken from the eve docs, not called).
- Deployment to Vercel, and a database-backed store.
- Real HR data: Telegram and Slack IDs in `hr.json` are placeholders.

**Known limitations:**

- Receipt fingerprints decode JPEG and PNG only; for WebP or HEIC photos, duplicate detection falls back to vendor/date/amount matching.
- The fare table covers 14 Ludhiana routes; other routes are listed as "not checked".
- "Wedding season" isn't checked against a calendar: the case file shows the dates and the reason, and the manager judges.
- The JSON store isn't safe for concurrent writers.

## Open questions for finance

- What are the real hotel limits by city and grade? All values in the skill are **SAMPLE values pending finance confirmation**.
- Are drinks ever reimbursable, for example with a senior client?
- Is ₹3,000 a month (and ₹250 a trip) the right no-receipt cap for autos?
- Who approves exceptions above a manager's limit, and is ₹5,000 the right threshold for the finance head?

## Project layout

```
agent/
  agent.ts                     model, defaultTools off, agent-wide decision gate
  instructions.md              behaviour and design rules
  skills/travel-policy.md      the policy (finance-editable), with a JSON block
  tools/                       22 tools: calculators, claim flow, views, decisions, ask_question
  subagents/receipt-reader/    strict-JSON receipt reader with its own image tool
  hooks/human-decision-guard.ts audit + alarm for decisions
  channels/                    telegram.ts, slack.ts, eve.ts (dev only)
  lib/                         policy, calc, hash, duplicates, checks, claims, views, redact, guard, store, identity
  lib/data/                    hr.json, past-claims.json, fares.json, policy.json (synced)
evals/                         cases.ts (34 labelled claims), *.eval.ts, fixtures/, results/
tests/                         vitest unit tests
scripts/                       chat, make-receipts, sync-policy, seed-dev-receipts, check-wiring, set-telegram-webhook, zip
docs/eve-notes.md              every eve API used, where it came from, and the departures
```
