import { fileURLToPath } from "node:url";

import { defineConfig } from "nitro";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  experimental: { database: true },
  serverDir: "./server",
  handlers: ["/api/links/**", "/api/clicks", "/api/me"].map((route) => ({
    route,
    middleware: true,
    handler: fileURLToPath(new URL("./server/guards/signed-in.ts", import.meta.url)),
  })),

  modules: ["h3-route-tools/nitro"],

  routeTools: {
    openapi: { document: { info: { title: "Links", version: "1.0.0" } } },
  },

  runtimeConfig: { sessionPassword: "" },
});
