import { defineConfig } from "nitro";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  serverDir: "./server",
  modules: ["h3-route-tools/nitro"],
  routeTools: {
    register: [{ route: "/api", handler: "./server/lib/api.ts" }],
    types: { fetchdts: true },
    openapi: { document: { info: { title: "Fixture", version: "1.0.0" } } },
  },
});
