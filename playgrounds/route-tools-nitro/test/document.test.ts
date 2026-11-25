import { H3 } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { describe, expect, it } from "vitest";

import { formatReport, loadEntries, resolveConfig } from "../src/runtime/document.ts";

const endpoint = defineEndpoint({ method: "GET", handler: () => "ok" });
const app = new H3().register(
  defineEndpoints({
    "/api/items": endpoint,
    "/api/items/:id": defineEndpoint({ handler: () => "any" }),
    "/outside": endpoint,
  }),
);
app.post("/api/items", () => "plain post");

describe("loadEntries", () => {
  it("expands a sub-app into the routes its nitro route reaches", async () => {
    const { entries, failures } = await loadEntries([
      { route: "/api/**", method: "", load: async () => ({ default: app }) },
      { route: "/health", method: "GET", load: async () => ({ default: endpoint }) },
    ]);
    expect(failures).toEqual([]);
    expect(entries.map(({ route, method }) => `${method || "*"} ${route}`)).toEqual([
      "* /api/items",
      "* /api/items/:id",
      "POST /api/items",
      "GET /health",
    ]);
  });

  it("restricts a sub-app to the method of its nitro route", async () => {
    const { entries } = await loadEntries([
      { route: "/api/**", method: "GET", load: async () => ({ default: app }) },
    ]);
    expect(entries.map(({ route, method }) => `${method} ${route}`)).toEqual([
      "GET /api/items",
      "GET /api/items/:id",
    ]);
  });

  it("reports a module that fails to import", async () => {
    const { entries, failures } = await loadEntries([
      {
        route: "/db",
        method: "GET",
        load: () => Promise.reject(new Error("DATABASE_URL is not set")),
      },
    ]);
    expect(entries).toEqual([]);
    expect(formatReport({ diagnostics: [], failures })).toBe(
      "error load-failed GET /db: DATABASE_URL is not set",
    );
  });
});

describe("resolveConfig", () => {
  it("merges the config file over the inline options, tags concatenated as mergeObject does", () => {
    const jsonSchema = () => undefined;
    const config = resolveConfig(
      {
        document: { info: { title: "Inline", version: "1.0.0" }, tags: [{ name: "a" }] },
        diagnostics: { "undocumented-route": "warning" },
      },
      {
        file: {
          document: { info: { title: "File", version: "2.0.0" }, tags: [{ name: "b" }] },
          diagnostics: { "missing-response": "off" },
          jsonSchema,
        },
      },
    );
    expect(config).toEqual({
      document: { info: { title: "File", version: "2.0.0" }, tags: [{ name: "a" }, { name: "b" }] },
      diagnostics: { "undocumented-route": "warning", "missing-response": "off" },
      jsonSchema,
    });
  });
});
