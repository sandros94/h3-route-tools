export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  experimental: {
    routeTypedFetch: true,
    strictRouteTypes: true,
  },
  routeTools: {
    types: { nuxtFetch: true },
    experimental: { strictEndpointFetch: true },
    openapi: { document: { info: { title: "Layered Shop", version: "2.0.0" } } },
  },
});
