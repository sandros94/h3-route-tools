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
    experimental: { strictEndpointFetch: true },
    openapi: { document: { info: { title: "Fixture", version: "2.0.0" } } },
  },
});
