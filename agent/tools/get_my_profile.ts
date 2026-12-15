import { defineTool } from "eve/tools";
import { z } from "zod";
import { callerOf } from "../lib/ctx";

export default defineTool({
  description: "Who the caller is in the HR records: name, role (employee, manager or finance), grade, base city and preferred language. Call it at the start of a conversation.",
  inputSchema: z.object({}),
  label: false,
  async execute(_input, ctx) {
    const p = callerOf(ctx);
    return { name: p.name, role: p.role, grade: p.grade, baseCity: p.baseCity, language: p.language ?? "en", phoneAllowanceMonthly: p.phoneAllowanceMonthly };
  },
});
