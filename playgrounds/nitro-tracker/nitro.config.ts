import { defineConfig } from "nitro";
import routeTools from "route-tools-nitro";
import type { FailOn, OpenAPIMode } from "route-tools-nitro";
import { conflictingHandlers } from "route-tools-nitro/fixtures";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  serverDir: "./server",
  modules: [routeTools],
  handlers: process.env.ROUTE_TOOLS_BROKEN ? conflictingHandlers : [],
  routeTools: {
    openapi: {
      mode: process.env.ROUTE_TOOLS_OPENAPI_MODE as OpenAPIMode | undefined,
      document: { info: { title: "Tracker", version: "1.0.0" } },
      diagnostics: { failOn: process.env.ROUTE_TOOLS_FAIL_ON as FailOn | undefined },
    },
  },
});
