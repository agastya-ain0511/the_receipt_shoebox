import { requireCaller, requireRole, type PrincipalLike } from "./identity";
import type { Person } from "./types";

/** The minimal slice of an eve tool context that Hisaab's tools read. */
export interface CallerCtx {
  session: { auth: { current: unknown } };
}

const principalOf = (ctx: CallerCtx) => ctx.session.auth.current as PrincipalLike | null;

export const callerOf = (ctx: CallerCtx): Person => requireCaller(principalOf(ctx));

export const employeeOf = (ctx: CallerCtx): Person => requireRole(principalOf(ctx), ["employee", "manager", "finance"]);

export const reviewerOf = (ctx: CallerCtx): Person => requireRole(principalOf(ctx), ["finance", "manager"]);
