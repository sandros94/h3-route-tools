import { defineHandler } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

/** Module shapes of handler files, as `typeof import("<file>")` types them. */
export const anyMethod = { default: defineEndpoint({ handler: () => ({ any: true as const }) }) };
export const getOnly = {
  default: defineEndpoint({ method: "GET", handler: () => "get" as const }),
};
export const postOnly = {
  default: defineEndpoint({ method: "POST", handler: () => "post" as const }),
};
export const multi = {
  default: defineEndpoint({
    validate: { params: z.object({ id: z.string() }) },

    get: { handler: () => "multi get" as const },
    delete: { handler: () => "multi delete" as const },
  }),
};
export const headed = {
  default: defineEndpoint({
    get: { handler: () => "headed get" as const },
    head: { handler: () => "headed head" as const },
  }),
};
export const queryOnly = {
  default: defineEndpoint({ method: "QUERY", handler: () => "query" as const }),
};
export const plain = { default: defineHandler(() => "plain" as const) };
export const wrongParams = {
  default: defineEndpoint({
    method: "GET",
    validate: { params: z.object({ id: z.string() }) },

    handler: () => "wrong" as const,
  }),
};

const items = defineEndpoint({
  get: { handler: () => ["record item"] as const },
  post: { handler: () => "record post" as const },
});
export const record = {
  default: defineEndpoints({
    "/": defineEndpoint({ method: "GET", handler: () => "root" as const }),
    "/items": items,
    "/items/:id": defineEndpoint({ handler: () => "record item by id" as const }),
    "/admin": defineEndpoints({
      "/stats": defineEndpoint({ method: "GET", handler: () => "stats" as const }),
    }),
  }),
};
export const tenantRecord = {
  default: defineEndpoints({
    "/x/:id": defineEndpoint({
      method: "GET",
      validate: { params: z.object({ tenant: z.string(), id: z.string() }).strict() },

      handler: () => "tenant" as const,
    }),
  }),
};
export const idRecord = {
  default: defineEndpoints({
    "/x/:id": defineEndpoint({
      method: "GET",
      validate: { params: z.object({ id: z.string() }).strict() },

      handler: () => "by id" as const,
    }),
  }),
};
export const notRecord = { default: getOnly.default };
export const noDefault = { endpoints: record.default };
