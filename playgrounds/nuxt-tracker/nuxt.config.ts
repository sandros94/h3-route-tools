export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  modules: ["h3-route-tools/nuxt"],
  experimental: {
    routeTypedFetch: true,
    strictRouteTypes: true,
  },
  routeTools: {
    types: { fetchdts: true, nuxtFetch: true },
    openapi: { document: { info: { title: "Nuxt Tracker", version: "1.0.0" } } },
  },
});
