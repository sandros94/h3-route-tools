import { defineConfig } from "nitro";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  experimental: { database: true },
  serverDir: "./server",

  modules: ["h3-route-tools/nitro"],

  routeTools: {
    openapi: { document: { info: { title: "Links", version: "1.0.0" } } },
  },

  runtimeConfig: { sessionPassword: "" },
});
