// eve's HTTP channel: used by `eve dev` (the REPL), `eve eval` and local curl.
// It accepts callers only on a local development server. Real users reach
// Hisaab through Telegram (employees) and Slack (finance and managers), so in
// production this channel admits nobody (eve fails closed).
//
// Dev identity switch: start `eve dev` with DEV_ACTING_AS=<person id> (for
// example DEV_ACTING_AS=rakesh), or send the header `x-hisaab-act-as: <id>`.
// The caller then becomes `dev:<id>`, which lib/identity.ts maps to the HR
// record. Both are ignored unless EVE_DEV=1, which only `eve dev` sets.
import { ForbiddenError, localDev } from "eve/channels/auth";
import { eveChannel, type EveAuthFn } from "eve/channels/eve";
import { findPerson } from "../lib/hr";
import { DEV_AUTHENTICATOR } from "../lib/identity";

const local = localDev();

const devIdentity: EveAuthFn = async (request) => {
  if (process.env.EVE_DEV !== "1") return null;
  // localDev() checks that this really is a local development server and a local caller.
  const caller = await local(request);
  if (!caller) return null;
  const actAs = request.headers.get("x-hisaab-act-as") ?? process.env.DEV_ACTING_AS;
  if (!actAs) return { ...caller, allowToolStubs: true };
  const person = findPerson(actAs);
  if (!person) throw new ForbiddenError({ message: `DEV_ACTING_AS / x-hisaab-act-as: no person "${actAs}" in the mock HR data.` });
  return {
    authenticator: DEV_AUTHENTICATOR,
    principalId: `dev:${person.id}`,
    principalType: "user",
    attributes: { name: person.name, role: person.role },
    allowToolStubs: true,
  };
};

export default eveChannel({
  auth: [devIdentity],
  // Dev only: let any dev persona join a session, like people sharing a Slack
  // thread, so approvals can be answered by someone other than the requester.
  // Whether their answer counts is still decided by the response policies.
  sessionAccess: (caller) => process.env.EVE_DEV === "1" && caller.authenticator === DEV_AUTHENTICATOR,
});
