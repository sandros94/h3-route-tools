export default defineNuxtConfig({
  modules: ["route-tools-nuxt"],
  routeTools: {
    openapi: {
      document: { info: { title: "Catalog Base", version: "1.0.0" } },
      diagnostics: { failOn: "error" },
    },
  },
});
