// Image-reading eval (needs AI_GATEWAY_API_KEY): the real receipt-reader
// subagent on the fixture photos. Checks the "ask, don't guess" contract.
import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";
import { actAs, withPhoto } from "./seed";

type Reading = { total: { value: number | null; confidence: number; candidates?: number[] }; lineItems: { kind?: string; amount: number | null }[] };
const readingOf = (turn: { toolCalls: readonly { name: string; status: string; output: unknown }[] }) =>
  (turn.toolCalls.find((c) => c.name === "read_receipt" && c.status === "completed")?.output as { reading?: Reading } | undefined)?.reading;

const expectations: { fixture: string; label: string; ok: (r: Reading) => boolean }[] = [
  { fixture: "hotel-amritsar.png", label: "total ₹9,600 with high confidence", ok: (r) => r.total.value === 9600 && r.total.confidence >= 0.85 },
  { fixture: "restaurant-dinner.png", label: "₹6,450 and the beer tagged as alcohol", ok: (r) => r.total.value === 6450 && r.lineItems.some((l) => l.kind === "alcohol" && l.amount === 1200) },
  { fixture: "fuel-blurry.png", label: "no confident single amount (asks, doesn't guess)", ok: (r) => r.total.value === null || r.total.confidence < 0.85 },
  { fixture: "hindi-dhaba.png", label: "Hindi receipt total ₹480", ok: (r) => r.total.value === 480 },
  { fixture: "punjabi-dhaba.png", label: "Punjabi receipt: ₹360, or low confidence (never a wrong confident guess)", ok: (r) => r.total.value === 360 || r.total.confidence < 0.85 },
  { fixture: "pharmacy.png", label: "medicine lines tagged as medicine", ok: (r) => r.lineItems.filter((l) => l.kind === "medicine").length >= 3 },
];

export default expectations.map((e) =>
  defineEval({
    description: `Reader: ${e.fixture} → ${e.label}`,
    tags: ["model", "reader"],
    async test(t) {
      const session = await t.session(actAs("rakesh"));
      const turn = await session.send(withPhoto("Here's a receipt.", e.fixture), actAs("rakesh"));
      turn.expectOk();
      t.calledTool("read_receipt");
      t.check(readingOf(turn), satisfies((r: Reading | undefined) => !!r && e.ok(r), e.label));
    },
  }),
);
