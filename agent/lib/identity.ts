// Maps an eve principal (the person behind a turn or a button press) to a
// person in the HR data. Everything Hisaab lets someone do depends on this.
import { personById, personBySlackId, personByTelegramId } from "./hr";
import type { Person } from "./types";

/** The parts of an eve SessionAuthContext / responder that identity needs. */
export interface PrincipalLike {
  principalId: string;
  authenticator?: string;
  principalType?: string;
}

export const DEV_AUTHENTICATOR = "hisaab-dev";

/** True only inside `eve dev` (which sets EVE_DEV=1) or the unit tests. */
export function devIdentityEnabled(): boolean {
  return process.env.EVE_DEV === "1" || process.env.HISAAB_TEST_DEV_IDENTITY === "1";
}

export function resolvePerson(principal: PrincipalLike | null | undefined): Person | undefined {
  if (!principal) return undefined;
  if (principal.principalType !== undefined && principal.principalType !== "user") return undefined;
  const id = principal.principalId;
  if (id.startsWith("telegram:")) {
    const parts = id.split(":");
    // telegram:<user> in private chats; telegram:<chat>:<user> in groups.
    return personByTelegramId(parts[parts.length - 1]!);
  }
  if (id.startsWith("slack:")) {
    const parts = id.split(":");
    if (parts.includes("bot")) return undefined;
    return personBySlackId(parts[parts.length - 1]!);
  }
  if (id.startsWith("dev:")) {
    // The dev identity switch is honoured only in local development.
    if (!devIdentityEnabled()) return undefined;
    if (principal.authenticator !== undefined && principal.authenticator !== DEV_AUTHENTICATOR) return undefined;
    return personById(id.slice(4));
  }
  return undefined;
}

/** Same as resolvePerson, but for a ctx.ask() responder ({ id, type }). */
export function resolveResponder(responder: { id: string; type?: string } | null | undefined): Person | undefined {
  if (!responder) return undefined;
  return resolvePerson({ principalId: responder.id, principalType: responder.type });
}

export class IdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityError";
  }
}

export function requireCaller(principal: PrincipalLike | null | undefined): Person {
  const person = resolvePerson(principal);
  if (!person) {
    throw new IdentityError(
      devIdentityEnabled()
        ? "I don't know who you are yet. In eve dev, start with DEV_ACTING_AS=<person id> (for example DEV_ACTING_AS=rakesh) or send the x-hisaab-act-as header."
        : "I can't match this account to anyone in the HR records, so I can't open a claim for it. Please ask finance to add your account.",
    );
  }
  return person;
}

export function requireRole(principal: PrincipalLike | null | undefined, roles: Person["role"][]): Person {
  const person = requireCaller(principal);
  if (!roles.includes(person.role)) {
    throw new IdentityError(`This is only available to ${roles.join(" or ")} users.`);
  }
  return person;
}
