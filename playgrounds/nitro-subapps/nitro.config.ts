import { defineConfig } from "nitro";
import routeTools from "route-tools-nitro";
import type { OpenAPIMode } from "route-tools-nitro";
import { conflictingHandlers } from "route-tools-nitro/fixtures";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  serverDir: "./server",
  modules: [routeTools],
  handlers: process.env.ROUTE_TOOLS_BROKEN ? conflictingHandlers : [],
  routeTools: {
    register: [{ route: "/api", handler: "./server/lib/api.ts" }],
    openapi: {
      mode: process.env.ROUTE_TOOLS_OPENAPI_MODE as OpenAPIMode | undefined,
      document: { info: { title: "Tracker sub-app", version: "1.0.0" } },
    },
  },
});
