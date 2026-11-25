import type { AutoImportName, NuxtOpenAPIMode } from "route-tools-nuxt";
import { conflictingHandlers } from "route-tools-nitro/fixtures";

export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  modules: ["route-tools-nuxt"],
  experimental: {
    routeTypedFetch: true,
    strictRouteTypes: true,
  },
  nitro: {
    handlers: process.env.ROUTE_TOOLS_BROKEN ? conflictingHandlers : [],
  },
  routeTools: {
    autoImports: (process.env.ROUTE_TOOLS_AUTO_IMPORTS?.split(",") as AutoImportName[]) ?? true,
    types: { fetchdts: true, nuxtFetch: true },
    openapi: {
      mode: process.env.ROUTE_TOOLS_OPENAPI_MODE as NuxtOpenAPIMode | undefined,
      document: { info: { title: "Nuxt Tracker", version: "1.0.0" } },
    },
  },
});
