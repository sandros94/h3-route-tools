export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  nitro: {
    experimental: { database: true },
  },

  modules: ["h3-route-tools/nuxt"],

  routeTools: {
    types: { nuxtFetch: true },
  },
});
