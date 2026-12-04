export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: false },
  css: ["~/assets/css/main.css"],
  experimental: {
    typedPages: true,
  },
  nitro: {
    experimental: { database: true },
  },

  modules: ["@nuxt/ui", "nuxt-formisch", "h3-route-tools/nuxt"],
});
