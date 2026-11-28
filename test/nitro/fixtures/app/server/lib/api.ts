import { HTTPError } from "nitro/h3";
import type { Middleware } from "nitro/h3";
import { defineEndpoint, defineEndpoints, getEndpointInput } from "h3-route-tools";
import * as v from "valibot";

const tag =
  (name: string): Middleware =>
  (event) => {
    event.res.headers.append("x-middleware", name);
  };

const requireAdmin: Middleware = (event) => {
  if (event.req.headers.get("authorization") !== "Bearer admin") {
    throw HTTPError.status(401, "Unauthorized", { message: "Admin token required" });
  }
};

export default defineEndpoints(
  {
    "/projects": defineEndpoint({
      method: "GET",
      validate: { response: v.array(v.object({ id: v.string() })) },
      handler: () => [{ id: "web" }],
    }),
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
      { middleware: [tag("admin"), requireAdmin] },
    ),
  },
  { middleware: [tag("api")] },
);
