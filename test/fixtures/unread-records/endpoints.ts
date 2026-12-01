import { defineEndpoint, defineEndpoints } from "h3-route-tools";

export const definition = { method: "GET", handler: () => "item" } as const;

export const admin = defineEndpoints({
  "/users": defineEndpoint({ method: "GET", handler: () => [] }),
});
