import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { z } from "zod";

export const definition = { method: "GET", handler: () => "item" } as const;

export const admin = defineEndpoints({
  "/users": defineEndpoint({ method: "GET", handler: () => [] }),
});

export const validate = { body: z.object({ text: z.string() }) };
