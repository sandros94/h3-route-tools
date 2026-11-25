export default defineNuxtConfig({
  modules: ["route-tools-nuxt"],
  routeTools: {
    register: [{ route: "/api/catalog", handler: "#layers/base/server/reviews" }],
    openapi: {
      document: { info: { title: "Catalog Base", version: "1.0.0" } },
      diagnostics: { failOn: "error" },
    },
  },
});
