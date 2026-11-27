import { defineConfig } from "nitro";
import type { FailOn, OpenAPIMode } from "h3-route-tools/nitro";
import { conflictingHandlers } from "../../test/smoke/fixtures/index.ts";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  serverDir: "./server",
  modules: ["h3-route-tools/nitro"],
  handlers: process.env.ROUTE_TOOLS_BROKEN ? conflictingHandlers : [],
  routeTools: {
    openapi: {
      mode: process.env.ROUTE_TOOLS_OPENAPI_MODE as OpenAPIMode | undefined,
      document: { info: { title: "Tracker", version: "1.0.0" } },
      diagnostics: { failOn: process.env.ROUTE_TOOLS_FAIL_ON as FailOn | undefined },
    },
  },
});
