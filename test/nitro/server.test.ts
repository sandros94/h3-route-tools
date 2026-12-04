import { describe, expect, it } from "vitest";

import { routeToolsServer } from "../../src/nitro/server.ts";
import { createStubNitro } from "./stub.ts";

describe("routeToolsServer", () => {
  it("serves the registered records and the OpenAPI document without writing the route types", () => {
    const { nitro, hooks } = createStubNitro({
      routeTools: { register: [{ route: "/api", handler: "./lib/api.ts" }], openapi: {} },
    });

    routeToolsServer.setup(nitro);

    expect(nitro.options.handlers).toEqual([
      { route: "/api/**", handler: "#route-tools/register/0", lazy: true },
    ]);
    expect(nitro.options.prerender.routes).toEqual(["/_openapi.json"]);
    expect([...hooks.keys()]).toEqual(["prerender:generate", "prerender:done"]);
  });
});
