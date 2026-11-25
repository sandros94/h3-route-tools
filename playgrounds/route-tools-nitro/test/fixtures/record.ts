import { defineEndpoint, defineEndpoints, getEndpointInput } from "h3-route-tools";
import type { Middleware } from "h3";

const tag =
  (name: string): Middleware =>
  (event) => {
    event.res.headers.append("x-middleware", name);
  };

export default defineEndpoints(
  {
    "/": defineEndpoint({ method: "GET", handler: () => "root" }),
    "/raw/:value": defineEndpoint({
      method: "GET",
      handler: (event) => getEndpointInput(event).params.value,
    }),
    "/admin": defineEndpoints(
      {
        "/decoded/:value": defineEndpoint({
          method: "GET",
          handler: (event) => getEndpointInput(event).params.value,
        }),
      },
      { middleware: [tag("admin")], decodeParams: true },
    ),
  },
  { middleware: [tag("record")], decodeParams: false },
);
