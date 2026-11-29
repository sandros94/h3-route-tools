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
  },

  modules: ["h3-route-tools/nuxt", "nuxt-auth-utils"],

  routeTools: {
    types: { nuxtFetch: true },
    experimental: { strictEndpointFetch: true },
    openapi: { document: { info: { title: "Nuxt Tracker", version: "1.0.0" } } },
  },

  runtimeConfig: {
    session: { maxAge: 60 * 60 * 24 * 7 },
  },
});
