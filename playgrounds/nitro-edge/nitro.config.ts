import { defineConfig } from "nitro";

export default defineConfig({
  compatibilityDate: "2026-11-01",
  preset: "cloudflare-module",
  serverDir: "./server",
  modules: ["h3-route-tools/nitro"],
  routeTools: {
    openapi: {
      document: { info: { title: "Edge", version: "1.0.0" }, servers: [{ url: "/" }] },
    },
    types: { fetchdts: true },
  },
});
