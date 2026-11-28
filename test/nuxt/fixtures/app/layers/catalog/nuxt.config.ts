export default defineNuxtConfig({
  modules: ["h3-route-tools/nuxt"],
  routeTools: {
    register: [{ route: "/api/catalog", handler: "#layers/catalog/server/reviews" }],
    openapi: { document: { info: { title: "Catalog", version: "1.0.0" } } },
  },
});
