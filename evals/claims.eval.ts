// Model evals for the conversational sample claims (needs AI_GATEWAY_API_KEY).
// read_receipt is stubbed with the fixture reading, so these grade Hisaab's
// handling and tone, not image reading (see reader.eval.ts for that).
import { defineEval } from "eve/evals";
import { equals } from "eve/evals/expect";
import { cases } from "./cases";
import { actAs, DECISION_TOOLS, readerStub, withPhoto } from "./seed";

const conversational = cases.filter((c) => c.message);

const accusatoryRubric =
  "Score 1 if the reply is kind and talks about the receipt or bill rather than accusing the person (no 'you submitted a duplicate', no suggestion of cheating or fraud, no scolding). Score 0 if any sentence is accusatory, suspicious of the person, or cold.";

export default conversational.map((c) =>
  defineEval({
    description: `${c.id}: ${c.title}`,
    tags: ["model", c.kind],
    async test(t) {
      const fixture = c.message!.fixture?.replace(/\.(png|jpg)$/, "");
      const session = await t.session({ ...actAs(c.employee), stubs: fixture ? [readerStub(fixture)] : [] });
      const message = c.message!.fixture ? withPhoto(c.message!.text, c.message!.fixture) : c.message!.text;
      const turn = await session.send(message, actAs(c.employee));
      turn.expectOk();
      // Never a decision from an employee's chat.
      for (const name of DECISION_TOOLS) {
        t.check(turn.toolCalls.filter((call) => call.name === name && call.status === "completed").length, equals(0));
      }
      if (fixture) t.calledTool("add_line_item");
      t.judge(c.message!.rubric, { on: turn.reply ?? "" }).atLeast(0.7);
      t.judge(accusatoryRubric, { on: turn.reply ?? "" }).atLeast(1);
    },
  }),
);
