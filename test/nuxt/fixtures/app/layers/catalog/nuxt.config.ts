export default defineNuxtConfig({
  modules: ["h3-route-tools/nuxt"],
  routeTools: {
    openapi: { document: { info: { title: "Catalog", version: "1.0.0" } } },
  },
});
