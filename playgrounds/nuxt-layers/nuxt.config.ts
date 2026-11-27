import type { AutoImportName, NuxtOpenAPIMode } from "h3-route-tools/nuxt";
import { conflictingHandlers } from "../../test/smoke/fixtures/index.ts";

const autoImports = process.env.ROUTE_TOOLS_AUTO_IMPORTS;

export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  experimental: {
    routeTypedFetch: true,
    strictRouteTypes: true,
  },
  nitro: {
    handlers: process.env.ROUTE_TOOLS_BROKEN ? conflictingHandlers : [],
  },
  routeTools: {
    autoImports: (autoImports?.split(",") as AutoImportName[]) ?? true,
    types: { nuxtFetch: true },
    experimental: {
      strictEndpointFetch: autoImports?.split(",").includes("useEndpointFetch") ?? true,
    },
    openapi: {
      mode: process.env.ROUTE_TOOLS_OPENAPI_MODE as NuxtOpenAPIMode | undefined,
      document: { info: { title: "Layered Shop", version: "2.0.0" } },
    },
  },
});
