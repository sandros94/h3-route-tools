import { defineConfig } from "nitro";
import type { OpenAPIMode } from "h3-route-tools/nitro";
import { conflictingHandlers } from "../../test/smoke/fixtures/index.ts";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  serverDir: "./server",
  modules: ["h3-route-tools/nitro"],
  handlers: process.env.ROUTE_TOOLS_BROKEN ? conflictingHandlers : [],
  routeTools: {
    register: [{ route: "/api", handler: "./server/lib/api.ts" }],
    openapi: {
      mode: process.env.ROUTE_TOOLS_OPENAPI_MODE as OpenAPIMode | undefined,
      document: { info: { title: "Tracker sub-app", version: "1.0.0" } },
    },
  },
});
