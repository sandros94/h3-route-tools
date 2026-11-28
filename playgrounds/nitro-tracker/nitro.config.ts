import { defineConfig } from "nitro";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  serverDir: "./server",
  modules: ["h3-route-tools/nitro"],
  routeTools: {
    openapi: {
      document: { info: { title: "Tracker", version: "1.0.0" } },
    },
  },
});
