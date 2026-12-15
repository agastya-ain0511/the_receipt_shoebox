# eve notes for Hisaab

Everything here was read from the installed package, `node_modules/eve` at **eve 1.14.0** (released 2026-12-14), pinned exactly in `package.json`. Every eve API call in the code should trace back to a line in this file. Where the docs disagree with the build prompt, the difference is recorded under "Departures".

## Runtime and CLI

- eve requires **Node.js >= 24** (`package.json` `engines` of the eve package). The workspace had Node 22; the build ran on Node 24.24.0.
- `eve init . --non-interactive` in an existing folder only added `agent/` and dependencies (no `tsconfig.json`, scripts or `AGENTS.md`). Those were copied from a fresh `eve init <name> --non-interactive` scaffold of the same version.
- CLI commands used: `eve dev` (REPL), `eve dev --no-ui` (prints `[DEV] ready at <url>`), `eve build`, `eve info [--json]`, `eve eval [path] [--json] [--strict]`.
- HTTP API (for local checks): `POST /eve/v1/session`, `GET /eve/v1/session/:id/stream`, `POST /eve/v1/session/:id`.
- `eve dev` sets `EVE_DEV=1`. A production server (`eve start`, Vercel, containers) does not.

## Project layout (docs/README.md, concepts/project-structure.mdx)

```
agent/agent.ts            defineAgent from "eve"
agent/instructions.md     always-on prompt
agent/tools/<name>.ts     filename = tool name
agent/skills/<name>.md    flat markdown skill; name from path
agent/subagents/<name>/agent.ts (+ instructions.md, tools/)   declared subagent
agent/hooks/<slug>.ts     defineHook from "eve/hooks"
agent/channels/<name>.ts  channel files
agent/lib/                shared code imported by other files
evals/evals.config.ts     defineEvalConfig  (evals/ sits at the APP ROOT, not under agent/)
evals/<name>.eval.ts      defineEval
```

## Agent config (agent-config.md)

- `import { defineAgent } from "eve"; export default defineAgent({ model, ... })`. `model` is required when `agent.ts` exists.
- Gateway model IDs are `provider/model` strings routed through Vercel AI Gateway (needs `AI_GATEWAY_API_KEY`, or Vercel OIDC). IDs seen in the bundled docs: `anthropic/claude-sonnet-5.5`, `anthropic/claude-sonnet-5`, `anthropic/claude-opus-5.5`. Hisaab uses `anthropic/claude-sonnet-5.5` (vision capable) for the root agent and the receipt reader.
- `defaultTools: false` removes the optional default tools: `bash`, `read_file`, `write_file`, `edit_file`, `web_fetch`, `web_search`, `agent`, `workflow` (concepts/built-in-tools.md). It does not remove the catalog tools (`eve__search`, `eve__tool`, `eve__skill`), which eve adds from what the session can reach.
- `tool: false` on the root agent also turns off the built-in `agent` copy tool (subagents/index.mdx).
- Agent-wide `approval` policy in `defineAgent({ approval })`: runs for every call and keeps the stricter of agent and tool policy (human-in-the-loop.md, "Gate every call from one policy").

## Tools (tools/index.mdx)

```ts
import { defineTool, toolOutput, toolOutputPart } from "eve/tools";
import { z } from "zod";
export default defineTool({ description, inputSchema: z.object({...}), approval?, label?, toModelOutput?, async execute(input, ctx) {} });
```

- Tools run in the app runtime (can read `process.env`, import from `lib/`).
- Output must be JSON-serializable.
- `ctx.session.auth.current` is the caller (`SessionAuthContext`: `authenticator`, `issuer?`, `principalId`, `principalType`, `attributes`).
- `ctx.approval?.responder` is the approver of an approved `defineTool` call (`ApprovalResponder extends SessionAuthContext`). It is **absent** for calls that needed no approval and **absent in workflow tools** (_parts/human-in-the-loop/authorizing-responses.md).
- `ctx.getSandbox()` returns the sandbox; `sandbox.readBinaryFile({ path })` returns `Uint8Array | null` (sandbox/index.mdx).
- `toModelOutput(output)` can return `toolOutput.content([toolOutputPart.text(...), toolOutputPart.file(base64, { mediaType })])` to show an image to a vision model.
- `disableTool()` from `eve/tools` disables a tool slot.

### Workflow tools (tools/workflows.mdx)

```ts
import { defineWorkflowTool } from "eve/tools";
export default defineWorkflowTool({ description, inputSchema, approval?, async execute(input, ctx) { "use workflow"; ... } });
async function step(...) { "use step"; ... }      // side effects, fs, process.env go in steps
```

- Body context: `session`, `callId`, `toolName`, `abortSignal`, `channel`, `agent`, `agents`, `ask`.
- Step context (when passed `ctx`): `session`, `callId`, `getSandbox`, ... `defineState` throws inside steps.
- `ctx.agent(name).send(message, { outputSchema, signal })` → `response.result()` → `{ data, reply, status, error }`. `send` accepts text, or file parts whose `data` must be an **HTTP(S) URL**: inline bytes, base64 and `data:` URLs are rejected (_parts/workflows/delegation-and-dynamic.mdx).
- `ctx.ask({ prompt, title?, display?: "confirmation"|"select"|"text", options?: [{ id, label, description?, style? }], allowFreeform? })` → `{ status: "answered", optionId?, text?, responder?: { id, type, issuer? } } | { status: "cancelled" } | { status: "unavailable" }` (types: `ToolAnswer` in `dist/src/tools/definition.d.ts`). Any person who can press the button can answer; the answer records them as `responder`.

## Human-in-the-loop and approvals (human-in-the-loop.md)

```ts
import { always, never, once, auto, steered } from "eve/tools/approval";
approval: always()
approval: { request: ApprovalPolicy, response?: ApprovalResponsePolicy, prompt?: ({ input, toolName, callId }) => string }
```

- `ApprovalPolicy(ctx)` gets `session` (incl. `session.auth.current`), `toolName`, `toolInput`, `callId`, `abortSignal`, and returns `"user-approval" | "not-applicable" | "approved" | "denied" | { type: "denied", reason }`.
- **A denied call never starts.** Its `call.settled` has `outcome: "rejected"`. This is how employees are stopped from even requesting a decision.
- `ApprovalResponsePolicy({ request, response, session, auth })`: `request.principal` (requester), `response.principal` (responder), `response.decision` (`approve` | `deny`). Return `{ status: "allowed" }` or `{ status: "rejected", reason }` (request stays open for another responder). Default without a response policy: only the requester can answer.
- `call.started.data.clearedBy` is `{ interactionId }` when a person approved, `{ policy: "approval" }` when a policy approved, omitted when no approval was needed.
- Opt-in `ask_question`: `agent/tools/ask_question.ts` → `import { askQuestion } from "eve/tools/ask_question"; export default askQuestion;`

## Hooks (guides/hooks.md) — **hooks observe; they cannot deny a tool call**

```ts
import { defineHook } from "eve/hooks";
import { call } from "eve/events";
export default defineHook({ events: { "call.started"(event, ctx) {}, "call.settled"(event, ctx) {} } });
```

- A hook runs **after** the event line is saved to the stream. Return values are ignored. Hooks can `ctx.cancel()` a turn or `ctx.end()` a session, but a `call.started` event means the call already started. There is no deny-a-call hook.
- `call(ctx.view, event.data.callId)` returns the call's `name`, `kind`, `input`, `output`, `state`.
- **Consequence for Hisaab (build prompt 7.8, "hooks only observe" branch):** the rule is enforced by (1) approval request policies that deny non-approvers, (2) `always()`-style user approval plus response policies on who may answer, (3) `assertHumanDecision()` as the first line of every decision tool's `execute`. The hook is the audit log and the alarm.

## Skills (skills.mdx)

- `agent/skills/travel-policy.md` is a skill named `travel-policy`. Frontmatter `description:` tells the model when to load it; loading happens with `eve__skill({ name })`.
- "Tools and hooks have no API to read skill files. When your code needs the same data, import it from a module in `lib/`." → the policy JSON block is synced from the skill into `agent/lib/data/policy.json` by `scripts/sync-policy.ts`, and a unit test fails if they ever differ.

## Subagents (subagents/index.mdx)

- `agent/subagents/<name>/agent.ts` exports `defineAgent({ description, model, tool?, defaultTools? })`. `description` is required.
- A declared subagent inherits nothing (own tools, own sandbox, own state). Without `defaultTools: false` it gets eve's default tools.
- `tool: false` hides it from the parent model; a workflow tool can still call `ctx.agent("<name>")`.
- The parent passes only a message (text, or HTTPS file URLs via `ctx.agent().send`).

## State (concepts/state.md)

- `defineState(name, initial)` from `eve/context`: per-session, not shared with subagents, throws inside workflow steps. Hisaab keeps its claims ledger in `lib/store.ts` instead, because finance needs every employee's claims across sessions.

## Channels

### eve HTTP channel (channels/eve.mdx, guides/auth-and-route-protection.md)

```ts
import { eveChannel } from "eve/channels/eve";
import { localDev, type AuthFn } from "eve/channels/auth";
export default eveChannel({ auth: [customAuthFn, localDev()] });
```

- An `AuthFn<Request>` returns `SessionAuthContext`, or `null` to skip to the next entry. `localDev()` accepts the stand-in `local-dev` caller only while `EVE_DEV=1` (or `vercel dev`).
- Hisaab's dev identity switch is an `AuthFn` that runs only when `EVE_DEV=1`: header `x-hisaab-act-as: <person id>` or env `DEV_ACTING_AS=<person id>` → principal `dev:<person id>`, authenticator `hisaab-dev`.

### Telegram (channels/telegram/index.mdx, reference.mdx) — **eve ships a built-in Telegram channel**

```ts
import { telegramChannel, defaultTelegramAuth } from "eve/channels/telegram";
export default telegramChannel({ botUsername, onMessage(ctx, message) { return { auth } | null }, uploadPolicy });
```

- Webhook: `POST /eve/v1/telegram`. Env: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET_TOKEN`. The channel rejects any request whose `X-Telegram-Bot-Api-Secret-Token` header doesn't match.
- One session per chat (or forum topic). Replies via `sendMessage` (plain text, split at 4096 chars).
- Photos/documents are downloaded with `getFile` and reach the agent as files (copied to `/workspace/.eve/attachments/<hash>/...` in the sandbox, sandbox/index.mdx "Inbound attachments"). For a photo, the adapter sorts Telegram's sizes and takes the largest (checked in `dist/src/channels/telegram/inbound.js`).
- Approvals and option questions render as inline-keyboard buttons; free-text questions as `ForceReply`.
- `onMessage(ctx, message)` gets `ctx.telegram` (`sendMessage`, `post`, ...) and `message` (`chat`, `from`, `messageId`, `text`, `caption`, `attachments`). `defaultTelegramAuth(message)` → principal `telegram:<userId>` in private chats.
- eve does **not** call `setWebhook`; `scripts/set-telegram-webhook.ts` does.

### Slack (channels/slack/index.mdx, reference parts)

```ts
import { slackChannel, defaultSlackAuth } from "eve/channels/slack";
export default slackChannel({ onAppMention, onDirectMessage, onAnswers });
```

- Portable credentials: `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`. Route: `/eve/v1/slack`.
- Approvals and `ctx.ask` questions render as buttons/selects in the thread.
- `defaultSlackAuth(message, ctx)` / `ctx.defaultAuth` → `principalId` `slack:<team>:<user>`, authenticator `slack-webhook`.
- `onAnswers(ctx, submission)` runs before a button click resumes the session; return `{ auth: ctx.defaultAuth }` or `null` to reject. Without it, Slack accepts every click.

## Evals (evals/*.mdx)

```ts
import { defineEval, defineEvalConfig, mockModel } from "eve/evals";
export default defineEval({ description, async test(t) { const turn = await t.send(msg, { headers }); t.calledTool("x"); t.judge("rubric", { on: turn.reply }); } });
```

- `evals/evals.config.ts` is required at the root of `evals/`. Judge default model `typesafe-ai/jev`.
- `t.send` / `session.send` / `session.respond` accept `headers` (used for `x-hisaab-act-as`).
- `session.sendFile(text, path, mediaType?)` attaches a local file.
- `t.calledTool`, `t.notCalledTool`, `t.awaitingInput()`, `session.requireInteraction()`, `session.respond([{ interactionId, optionId }])`.
- `mockModel(responder)` gives a deterministic model (`{ text, toolCalls }`), for a separate test agent.
- Evals talk to a real agent over HTTP, so model-driven evals need `AI_GATEWAY_API_KEY`.

## Default tools disabled

`defineAgent({ defaultTools: false, tool: false })` on the root agent and `defaultTools: false` on the receipt-reader subagent. Removed: `bash`, `read_file`, `write_file`, `edit_file`, `web_fetch`, `web_search`, `agent`, `workflow`. Hisaab handles money and needs none of them. Kept (cannot be removed, and harmless): `eve__skill` (loads the policy skill), `eve__search`/`eve__tool` catalog tools.

## Departures from the build prompt

1. **Telegram uses eve's built-in `telegramChannel`, not a hand-written custom HTTP channel.** The built-in channel already verifies `X-Telegram-Bot-Api-Secret-Token`, downloads photos with `getFile`, keeps one session per chat, replies with `sendMessage` and renders questions and approvals as inline keyboards. Reimplementing it would add risk without adding anything. Hisaab adds what the built-in lacks: (a) mapping the Telegram user to an HR employee in `onMessage`, with a polite reply and no processing for unknown users; (b) dropping repeated deliveries. The `onMessage` hook receives the message, not the raw update, so dedupe is keyed on `chat.id:messageId` (a Telegram retry redelivers the same message) rather than `update_id`.
2. **Env var name:** `TELEGRAM_WEBHOOK_SECRET_TOKEN` (what eve reads), not `TELEGRAM_WEBHOOK_SECRET`.
3. **Evals live in `evals/` at the app root**, not `agent/evals/`, because eve discovers them there.
4. **The receipt reader is a declared subagent reached through a workflow tool.** eve only lets a parent pass a subagent text or HTTPS file URLs, and Telegram photos arrive as bytes in the session sandbox. So `tools/read_receipt.ts` (a workflow tool) reads the attachment bytes in a step, stores them in Hisaab's store, and sends the subagent the image id. The subagent's own `load_receipt_image` tool returns the image to its vision model as a file part. The reply is structured with `outputSchema`.
5. **duplicate-detective subagent dropped.** Perceptual hashes (dHash at four rotations) plus vendor/date/amount matching classify the exact, cropped, re-compressed and rotated fixture copies as `exact` or `likely` in unit tests, so a second vision call adds cost without changing a decision. It would also need the same image hand-off as the reader.
6. **Manager's three options use `ctx.ask` in a workflow tool (`decide_exception`).** The options and amounts are computed in code; the manager's button press picks one; the free-text "another amount" comes from the manager's typed reply. `ctx.approval` doesn't exist in workflow tools, so the human check uses `answer.responder`, and the tool's approval request policy denies every caller who isn't an eligible approver.
7. **Policy sync:** the skill can't be read by code at runtime, so `scripts/sync-policy.ts` copies the skill's JSON block to `agent/lib/data/policy.json` (run by `predev`, `prebuild` and `pretest`), and a unit test fails if the two ever differ.
8. **Finance head:** the mock HR file has exactly the seven people the prompt lists. Harpreet is marked `financeHead: true` so that the ">₹5,000 overage goes to the finance head" rule has someone to route to.

## Learned while building (verified on eve 1.14.0)

- **Offline builds:** without network access to `ai-gateway.vercel.sh`, `eve info`/`eve build` fail to load model metadata unless `modelContextWindowTokens` is set on the agent. Both `agent.ts` files set `modelContextWindowTokens: 200_000`.
- **`eve info`** prints tools, skills, subagents and schedules; `eve info --json` adds channels. Hooks have no line in either; the guard hook shows up in `.eve/compile/agent-entry.mjs` as `{"kind":"hook", ... "hooks/human-decision-guard.ts"}`.
- **Environment in `eve dev`:** built-in channel credentials (`TELEGRAM_*`, `SLACK_*`) were only picked up from `.env.local`, not from the shell environment. Variables read by Hisaab's own code at request time (`DEV_ACTING_AS`, `HISAAB_DEV_DRIVER`, `HISAAB_DATA_DIR`) work from either.
- **Dev sessions:** the eve channel only lets session members post to a session. `sessionAccess` (dev only) admits other dev personas, so a manager can answer an approval opened in finance's session, as people in one Slack thread would. The response policies still decide whether the answer counts.
- **Approvals in practice:** `session.respond([{ interactionId, optionId: "approve" }])` from a person the response policy rejects leaves the request open (`status: "awaiting-input"`); the call never runs.
- **`ctx.ask` free text:** answered with `respond([{ interactionId, text: "8,000" }])`; the answer carries `responder`.
- **Evals:** eve bundles eval files into `node_modules/.cache/eve/evals/`, so `import.meta.url` paths break; eval helpers read fixtures from `process.cwd()` (the app root). `turn.awaitingInput()` checks one turn; `t.awaitingInput()` checks the end of the whole run.
- **Tool stubs in evals** work with the dev auth function returning `allowToolStubs: true` (only while `EVE_DEV=1`).
- **Scripted model for wiring checks:** `mockModel` from `eve/evals` can stand in for the model (`agent/lib/dev-driver-model.ts`), switched on only when `EVE_DEV=1` and `HISAAB_DEV_DRIVER=1`. `eve build` still bundles it; it is unreachable in production because `EVE_DEV` is never set there.
- **Telegram webhook in `eve dev`:** a POST to `/eve/v1/telegram` without the secret header, or with a wrong one, gets `401`. With the right one it returns `200` and runs `onMessage`.
- **Slack in `eve dev`:** a POST to `/eve/v1/slack` with a bad `x-slack-signature` gets `401`. With a valid signature, `onAppMention` decides; only a finance/manager mention started a turn (checked with `eve traces list --json`).
