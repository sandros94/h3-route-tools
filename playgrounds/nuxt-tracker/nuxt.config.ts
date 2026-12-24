import { fileURLToPath } from "node:url";

export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  experimental: {
    routeTypedFetch: true,
    typedPages: true,
    strictRouteTypes: true,
  },
  nitro: {
    experimental: { database: true },
    handlers: ["/api/users", "/api/projects/**"].map((route) => ({
      route,
      middleware: true,
      handler: fileURLToPath(new URL("./server/guards/signed-in.ts", import.meta.url)),
    })),
  },

  modules: ["h3-route-tools/nuxt", "nuxt-auth-utils"],

  routeTools: {
    openapi: { document: { info: { title: "Nuxt Tracker", version: "1.0.0" } } },
  },

  runtimeConfig: {
    session: { maxAge: 60 * 60 * 24 * 7 },
  },
});
