import { HTTPError } from "nitro/h3";
import type { H3Event, Middleware } from "nitro/h3";
import * as v from "valibot";

export const User = v.object({
  id: v.string(),
  name: v.string(),
  role: v.picklist(["member", "admin"]),
});
export type User = v.InferOutput<typeof User>;

declare module "nitro/h3" {
  interface H3EventContext {
    user?: User;
  }
}

const sessions = new Map<string, User>([
  ["member-token", { id: "u1", name: "Ada", role: "member" }],
  ["admin-token", { id: "u2", name: "Grace", role: "admin" }],
]);

function unauthorized(): HTTPError {
  return new HTTPError({
    status: 401,
    statusText: "Unauthorized",
    message: "Missing or invalid bearer token",
    headers: { "www-authenticate": 'Bearer realm="notes"' },
  });
}

/** Authenticates the bearer token onto `event.context.user`, or answers 401. */
export const requireUser: Middleware = (event) => {
  const token = /^Bearer (\S+)$/.exec(event.req.headers.get("authorization") ?? "")?.[1];
  const user = token ? sessions.get(token) : undefined;
  if (!user) throw unauthorized();
  event.context.user = user;
};

/** Answers 403 unless the authenticated user has `role`. */
export function requireRole(role: User["role"]): Middleware {
  return (event) => {
    if (currentUser(event).role !== role) {
      throw new HTTPError({ status: 403, statusText: "Forbidden", message: `Requires ${role}` });
    }
  };
}

/** The user `requireUser` authenticated. */
export function currentUser(event: H3Event): User {
  const user = event.context.user;
  if (!user) throw unauthorized();
  return user;
}
