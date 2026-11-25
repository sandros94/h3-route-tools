import { H3, defineHandler } from "h3";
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
export const plain = { default: defineHandler(() => "plain" as const) };
export const wrongParams = {
  default: defineEndpoint({
    method: "GET",
    validate: { params: z.object({ id: z.string() }) },
    handler: () => "wrong" as const,
  }),
};

const subRoutes = defineEndpoints({
  "/api": defineEndpoints({
    "/items": defineEndpoint({ method: "GET", handler: () => ["sub item"] as const }),
    "/items/:id": defineEndpoint({ method: "GET", handler: () => "sub item by id" as const }),
  }),
  "/outside": defineEndpoint({ method: "GET", handler: () => "unreachable" as const }),
});
export const subApp = { endpoints: subRoutes, default: new H3().register(subRoutes) };
export const erasedSubApp = { default: new H3().register(subRoutes) };
