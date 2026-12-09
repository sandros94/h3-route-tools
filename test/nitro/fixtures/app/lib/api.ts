import { defineEndpoint, defineEndpoints, getEndpointInput } from "h3-route-tools";
import { HTTPError } from "nitro/h3";
import type { H3Event, Middleware } from "nitro/h3";
import { useRuntimeConfig } from "nitro/runtime-config";
import * as v from "valibot";

export default defineEndpoints(
  {
    "/projects": defineEndpoint({
      method: "GET",
      validate: { response: v.array(v.object({ id: v.string() })) },

      handler: () => [{ id: "web" }],
    }),
    "/items": defineEndpoint({
      get: { handler: () => ["record item"] },
      post: { handler: () => "record post" as const },
    }),
    "/items/:id": defineEndpoint({ handler: () => "record item by id" as const }),
    "/raw/:value": defineEndpoint({
      method: "GET",

      handler: (event) => getEndpointInput(event).params.value,
    }),
    "/admin": defineEndpoints(
      {
        "/decoded/:value": defineEndpoint({
          method: "GET",
          decodeParams: true,

          handler: (event) => getEndpointInput(event).params.value,
        }),
      },
      { middleware: [createTraceMiddleware("admin"), assertAdmin] },
    ),
  },
  { middleware: [createTraceMiddleware("api")] },
);

/** Creates a middleware appending `name` to the `x-middleware` response header. */
function createTraceMiddleware(name: string): Middleware {
  return (event) => {
    event.res.headers.append("x-middleware", name);
  };
}

/** Admits the service calls carrying the API token the deployment sets in `NITRO_ADMIN_TOKEN`. */
function assertAdmin(event: H3Event): void {
  const { adminToken } = useRuntimeConfig();

  if (!adminToken || event.req.headers.get("authorization") !== `Bearer ${adminToken}`) {
    throw HTTPError.status(401, "Unauthorized", { message: "Admin token required" });
  }
}
