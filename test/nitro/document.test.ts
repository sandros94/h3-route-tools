import { H3 } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { getRouteEntries } from "h3-route-tools/openapi";
import * as rou3 from "rou3";
import { describe, expect, it } from "vitest";

import { formatReport, loadEntries, resolveConfig } from "../../src/nitro/runtime/document.ts";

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

  describe("matches the sub-app routes its nitro route reaches as rou3 does", () => {
    // nitro routes of a registered record (`/api/**`, `/**`) or of a route file exporting an h3 app
    const OUTER = ["/api/**", "/**", "/api/**:rest", "/api/:id", "/api", "/api/", "/v/*/x"];
    // the routes of a record mounted under its prefix, concrete and patterns
    const INNER = [
      "/",
      "/api",
      "/api/",
      "/apix",
      "/api/items",
      "/api/items/:id",
      "/api/items/:id/sub",
      "/api/admin/stats",
      "/api/:id",
      "/api/*",
      "/api/**",
      "/api/**:rest",
      "/v/1/x",
      "/v/:n/x",
      "/v/*/x",
      "/v/1/y",
      "/other",
    ];
    const inner = new H3();
    for (const route of INNER) inner.all(route, () => "ok");

    it.each(OUTER)("under %s", async (outer) => {
      const router = rou3.createRouter<true>();
      rou3.addRoute(router, "", outer, true);
      const expected = getRouteEntries(inner)
        .filter(({ route }) => rou3.findRoute(router, "GET", route) !== undefined)
        .map(({ route }) => route);
      const { entries } = await loadEntries([
        { route: outer, method: "", load: async () => ({ default: inner }) },
      ]);
      expect(entries.map(({ route }) => route)).toEqual(expected);
    });
  });

  it("documents a sub-app served under nitro's base URL at the paths it serves there", async () => {
    const based = new H3()
      .get("/base/api/items", () => "served")
      .get("/base", () => "base")
      .get("/api/other", () => "never reached")
      .get("/based/api/items", () => "never reached");
    const { entries } = await loadEntries([
      { route: "/api/**", method: "", base: "/base", load: async () => ({ default: based }) },
    ]);
    expect(entries.map(({ route }) => route)).toEqual(["/api/items"]);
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
    const jsonSchema = { valibot: () => undefined };
    const config = resolveConfig(
      {
        document: { info: { title: "Inline", version: "1.0.0" }, tags: [{ name: "a" }] },
        diagnostics: { "undocumented-route": "warning" },
      },
      {
        files: [
          {
            document: { info: { title: "File", version: "2.0.0" }, tags: [{ name: "b" }] },
            diagnostics: { "missing-response": "off" },
            jsonSchema,
          },
        ],
      },
    );
    expect(config).toEqual({
      document: { info: { title: "File", version: "2.0.0" }, tags: [{ name: "a" }, { name: "b" }] },
      diagnostics: { "undocumented-route": "warning", "missing-response": "off" },
      jsonSchema,
    });
  });

  it("merges partial documents, defaulting the info title and version no source sets", () => {
    const config = resolveConfig(
      { document: { tags: [{ name: "inline" }] }, diagnostics: {} },
      {
        files: [
          { document: { info: { description: "The app" } } },
          { document: { info: { version: "0.2.0" }, tags: [{ name: "layer" }] } },
        ],
      },
    );
    expect(config.document).toEqual({
      info: { title: "Nitro Server Routes", version: "0.2.0", description: "The app" },
      tags: [{ name: "inline" }, { name: "layer" }],
    });
    expect(
      resolveConfig(
        { document: { info: { title: "Inline", version: "1.0.0" } }, diagnostics: {} },
        { files: [{ document: { info: { title: undefined } } }] },
      ).document,
    ).toEqual({ info: { title: "Nitro Server Routes", version: "1.0.0" } });
  });

  it("merges each config file over the ones after it, converters and library options vendor by vendor", () => {
    const layerSchema = { valibot: () => undefined };
    const appSchema = { arktype: () => undefined };
    const libraryOptions = { zod: { unrepresentable: "any" } } as const;
    const config = resolveConfig(
      { document: { info: { title: "Inline", version: "1.0.0" } }, diagnostics: {} },
      {
        files: [
          {
            document: { info: { title: "App", version: "1.0.0" } },
            diagnostics: { "missing-response": "warning" },
            jsonSchema: appSchema,
          },
          {
            document: { info: { title: "Layer", version: "0.1.0" }, tags: [{ name: "layer" }] },
            diagnostics: { "missing-response": "off", "undocumented-route": "warning" },
            jsonSchema: layerSchema,
            libraryOptions,
          },
        ],
      },
    );
    expect(config).toEqual({
      document: { info: { title: "App", version: "1.0.0" }, tags: [{ name: "layer" }] },
      diagnostics: { "missing-response": "warning", "undocumented-route": "warning" },
      jsonSchema: { ...layerSchema, ...appSchema },
      libraryOptions,
    });
  });
});
