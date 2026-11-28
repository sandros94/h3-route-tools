import { defineConfig } from "nitro";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  serverDir: "./server",
  modules: ["h3-route-tools/nitro"],
  routeTools: {
    register: [{ route: "/api", handler: "./server/lib/api.ts" }],
    openapi: {
      document: { info: { title: "Tracker sub-app", version: "1.0.0" } },
    },
  },
});
