import { H3 } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { getRouteEntries } from "h3-route-tools/openapi";
import * as rou3 from "rou3";
import { describe, expect, it } from "vitest";

import {
  buildDocument,
  formatReport,
  loadEntries,
  resolveConfig,
} from "../../src/nitro/runtime/document.ts";
import type { RouteLoader } from "../../src/nitro/runtime/document.ts";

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

describe("loadEntries of registered records", () => {
  const multi = defineEndpoint({ get: { handler: () => "get" }, post: { handler: () => "post" } });
  const record = (prefix: string, routes: Parameters<typeof defineEndpoints>[0]): RouteLoader => ({
    route: `${prefix === "/" ? "" : prefix}/**`,
    method: "",
    record: prefix,
    load: async () => ({
      default: new H3().register(defineEndpoints({ [prefix]: defineEndpoints(routes) })),
    }),
  });
  const file = (route: string, method: string): RouteLoader => ({
    route,
    method,
    load: async () => ({ default: endpoint }),
  });
  const headed = defineEndpoint({ get: { handler: () => "get" }, head: { handler: () => "" } });
  const listed = (entries: readonly { route: string; method?: string }[]) =>
    entries.map(({ route, method }) => `${method || "*"} ${route}`);

  it("leaves out the record operations another nitro route serves first", async () => {
    const { entries, shadowed } = await loadEntries([
      file("/api/:id", "GET"),
      file("/api/admin/**", ""),
      record("/api", { "/projects": multi, "/admin/stats": endpoint, "/other": endpoint }),
    ]);
    expect(listed(entries)).toEqual(["GET /api/:id", "* /api/admin/**", "POST /api/projects"]);
    expect(shadowed).toEqual([
      {
        route: "/api/projects",
        method: "GET",
        record: "/api",
        by: { route: "/api/:id", method: "GET" },
      },
      {
        route: "/api/admin/stats",
        method: "GET",
        record: "/api",
        by: { route: "/api/admin/**", method: "" },
      },
      {
        route: "/api/other",
        method: "GET",
        record: "/api",
        by: { route: "/api/:id", method: "GET" },
      },
    ]);
  });

  it("serves HEAD by the HEAD route of a GET route's pattern", async () => {
    const both = await loadEntries([
      file("/api/:id", "GET"),
      file("/api/:id", "HEAD"),
      record("/api", { "/projects": headed }),
    ]);
    expect(both.shadowed.map(({ method, by }) => `${method} by ${by.method}`)).toEqual([
      "GET by GET",
      "HEAD by HEAD",
    ]);
  });

  it("leaves out the record paths an inner record serves", async () => {
    const { entries, shadowed } = await loadEntries([
      record("/api", { "/admin/outer": endpoint, "/kept": endpoint }),
      record("/api/admin", { "/inner": endpoint }),
    ]);
    expect(listed(entries)).toEqual(["* /api/kept", "* /api/admin/inner"]);
    expect(shadowed).toEqual([
      {
        route: "/api/admin/outer",
        method: "GET",
        record: "/api",
        by: { route: "/api/admin/**", method: "" },
      },
    ]);
  });

  it("leaves out the record operations a route on the record's catch-all outranks it on", async () => {
    const routes = { "/": multi, "/projects": multi };
    const taken = async (other: RouteLoader) =>
      (await loadEntries([record("/api", routes), other])).shadowed.map(
        ({ route, method }) => `${method} ${route}`,
      );
    const every = ["GET /api", "POST /api", "GET /api/projects", "POST /api/projects"];
    expect(await taken(file("/api/:path(.*)", ""))).toEqual(every);
    expect(await taken(file("/api/*", ""))).toEqual(every);
    expect(await taken(file("/api/**:rest", ""))).toEqual([
      "GET /api/projects",
      "POST /api/projects",
    ]);
    expect(await taken(file("/api/**", "POST"))).toEqual(["POST /api", "POST /api/projects"]);
    // a tie, which nitro gives to the one registered first
    expect(await taken(file("/api/**", ""))).toEqual([]);
  });

  it("keeps what may or may not reach the record", async () => {
    const { entries, shadowed } = await loadEntries([
      file("/:x/projects", ""),
      file("/api/projects/a", ""),
      file("/api/projects", "GET"),
      record("/api", { "/projects": multi }),
    ]);
    expect(shadowed).toEqual([]);
    expect(listed(entries).at(-1)).toEqual("* /api/projects");
  });

  it("reports them as record-shadowed", async () => {
    const { entries, failures, shadowed } = await loadEntries([
      file("/api/:id", ""),
      record("/api", { "/projects": multi }),
    ]);
    const build = await buildDocument(entries, {
      config: { document: { info: { title: "t", version: "1" } } },
      failures,
      shadowed,
    });
    expect(Object.keys(build.document.paths ?? {})).toEqual(["/api/{id}"]);
    expect(formatReport(build)).toBe(
      [
        "warning record-shadowed GET /api/projects of the record under /api is never served: nitro serves it by * /api/:id",
        "warning record-shadowed POST /api/projects of the record under /api is never served: nitro serves it by * /api/:id",
      ].join("\n"),
    );
    const off = await buildDocument(entries, {
      config: {
        document: { info: { title: "t", version: "1" } },
        diagnostics: { "record-shadowed": "off" },
      },
      failures,
      shadowed,
    });
    expect(off.diagnostics.map(({ code }) => code)).not.toContain("record-shadowed");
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
