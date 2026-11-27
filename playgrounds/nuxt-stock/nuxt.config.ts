// The module with Nuxt's own `$fetch` typing: `types.nuxtFetch` off leaves Nuxt's route types as
// stock Nuxt writes them.
export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  modules: ["h3-route-tools/nuxt"],
  routeTools: { types: { nuxtFetch: false } },
});
