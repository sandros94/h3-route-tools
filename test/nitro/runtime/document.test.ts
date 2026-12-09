import { H3 } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import { getRouteEntries } from "h3-route-tools/openapi";
import * as rou3 from "rou3";
import { describe, expect, it } from "vitest";

import {
  generateDocument,
  formatReport,
  loadEntries,
  resolveConfig,
} from "../../../src/nitro/runtime/document.ts";
import type { RouteLoader } from "../../../src/nitro/runtime/document.ts";

const getOnly = defineEndpoint({ method: "GET", handler: () => "ok" });
const getAndPost = defineEndpoint({
  get: { handler: () => "get" },
  post: { handler: () => "post" },
});
const subApp = new H3()
  .register(
    defineEndpoints({
      "/api/items": getOnly,
      "/api/items/:id": defineEndpoint({ handler: () => "any" }),
      "/outside": getOnly,
    }),
  )
  .post("/api/items", () => "plain post");

describe("loadEntries", () => {
  it("expands a sub-app into the routes its nitro route reaches", async () => {
    const { entries, failures } = await loadEntries([
      { route: "/api/**", method: "", load: async () => ({ default: subApp }) },
      { route: "/health", method: "GET", load: async () => ({ default: getOnly }) },
    ]);

    expect(failures).toEqual([]);
    expect(toRouteLabels(entries)).toEqual([
      "* /api/items",
      "* /api/items/:id",
      "POST /api/items",
      "GET /health",
    ]);
  });

  it("restricts a sub-app to the method of its nitro route", async () => {
    const { entries } = await loadEntries([
      { route: "/api/**", method: "GET", load: async () => ({ default: subApp }) },
    ]);

    expect(entries.map(({ route, method }) => `${method} ${route}`)).toEqual([
      "GET /api/items",
      "GET /api/items/:id",
    ]);
  });

  describe("matches the sub-app routes its nitro route reaches as rou3 does", () => {
    // nitro routes of a registered record (`/api/**`, `/**`) or of a route file exporting an h3 app
    const OUTER_ROUTES = ["/api/**", "/**", "/api/**:rest", "/api/:id", "/api", "/api/", "/v/*/x"];
    // the routes of a record mounted under its prefix, concrete and patterns
    const INNER_ROUTES = [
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
    const innerApp = new H3();
    for (const route of INNER_ROUTES) innerApp.all(route, () => "ok");

    it.each(OUTER_ROUTES)("under %s", async (outerRoute) => {
      const router = rou3.createRouter<true>();
      rou3.addRoute(router, "", outerRoute, true);
      const expected = getRouteEntries(innerApp)
        .filter(({ route }) => rou3.findRoute(router, "GET", route) !== undefined)
        .map(({ route }) => route);

      const { entries } = await loadEntries([
        { route: outerRoute, method: "", load: async () => ({ default: innerApp }) },
      ]);

      expect(entries.map(({ route }) => route)).toEqual(expected);
    });
  });

  it("documents a sub-app served under nitro's base URL at the paths it serves there", async () => {
    const basedApp = new H3()
      .get("/base/api/items", () => "served")
      .get("/base", () => "base")
      .get("/api/other", () => "never reached")
      .get("/based/api/items", () => "never reached");

    const { entries } = await loadEntries([
      { route: "/api/**", method: "", base: "/base", load: async () => ({ default: basedApp }) },
    ]);

    expect(entries.map(({ route }) => route)).toEqual(["/api/items"]);
  });

  it("reports a module that fails to import, by the message of what it threw", async () => {
    const { entries, failures } = await loadEntries([
      {
        route: "/db",
        method: "GET",
        load: () => Promise.reject(new Error("DATABASE_URL is not set")),
      },
      { route: "/cache", method: "", load: () => Promise.reject("no cache driver") },
    ]);

    expect(entries).toEqual([]);
    expect(failures).toEqual([
      { route: "/db", method: "GET", message: "DATABASE_URL is not set" },
      { route: "/cache", method: "", message: "no cache driver" },
    ]);
  });

  describe("of registered records", () => {
    it("leaves out the record operations another nitro route serves first", async () => {
      const { entries, shadowed } = await loadEntries([
        createFileLoader("/api/:id", "GET"),
        createFileLoader("/api/admin/**", ""),
        createRecordLoader("/api", {
          "/projects": getAndPost,
          "/admin/stats": getOnly,
          "/other": getOnly,
        }),
      ]);

      expect(toRouteLabels(entries)).toEqual([
        "GET /api/:id",
        "* /api/admin/**",
        "POST /api/projects",
      ]);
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
      const { shadowed } = await loadEntries([
        createFileLoader("/api/:id", "GET"),
        createFileLoader("/api/:id", "HEAD"),
        createRecordLoader("/api", {
          "/projects": defineEndpoint({
            get: { handler: () => "get" },
            head: { handler: () => "" },
          }),
        }),
      ]);

      expect(shadowed.map(({ method, by }) => `${method} by ${by.method}`)).toEqual([
        "GET by GET",
        "HEAD by HEAD",
      ]);
    });

    it("lists the methods routes for one method take from a record endpoint answering every method", async () => {
      const { entries, shadowed } = await loadEntries([
        createFileLoader("/api/:id", "GET"),
        createFileLoader("/api/:id", "POST"),
        createRecordLoader("/api", { "/projects": defineEndpoint({ handler: () => "any" }) }),
      ]);

      expect(toRouteLabels(entries).at(-1)).toEqual("* /api/projects");
      expect(shadowed.map(({ route, method, by }) => `${method} ${route} by ${by.method}`)).toEqual(
        ["GET /api/projects by GET", "HEAD /api/projects by GET", "POST /api/projects by POST"],
      );
    });

    it("leaves out the record paths an inner record serves", async () => {
      const { entries, shadowed } = await loadEntries([
        createRecordLoader("/api", { "/admin/outer": getOnly, "/kept": getOnly }),
        createRecordLoader("/api/admin", { "/inner": getOnly }),
      ]);

      expect(toRouteLabels(entries)).toEqual(["* /api/kept", "* /api/admin/inner"]);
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
      const everyOperation = ["GET /api", "POST /api", "GET /api/projects", "POST /api/projects"];

      expect(await listShadowedBy(createFileLoader("/api/:path(.*)", ""))).toEqual(everyOperation);
      expect(await listShadowedBy(createFileLoader("/api/*", ""))).toEqual(everyOperation);
      expect(await listShadowedBy(createFileLoader("/api/**:rest", ""))).toEqual([
        "GET /api/projects",
        "POST /api/projects",
      ]);
      expect(await listShadowedBy(createFileLoader("/api/**", "POST"))).toEqual([
        "POST /api",
        "POST /api/projects",
      ]);
      // a tie, which nitro gives to the one registered first
      expect(await listShadowedBy(createFileLoader("/api/**", ""))).toEqual([]);
    });

    it("keeps what may or may not reach the record", async () => {
      const { entries, shadowed } = await loadEntries([
        createFileLoader("/:x/projects", ""),
        createFileLoader("/api/projects/a", ""),
        createFileLoader("/api/projects", "GET"),
        createRecordLoader("/api", { "/projects": getAndPost }),
      ]);

      expect(shadowed).toEqual([]);
      expect(toRouteLabels(entries).at(-1)).toEqual("* /api/projects");
    });
  });
});

describe("generateDocument", () => {
  it("reports the shadowed record operations as record-shadowed, unless turned off", async () => {
    const info = { title: "t", version: "1" };
    const { entries, failures, shadowed } = await loadEntries([
      createFileLoader("/api/:id", ""),
      createRecordLoader("/api", { "/projects": getAndPost }),
    ]);

    const build = await generateDocument(entries, {
      config: { document: { info } },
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

    const silenced = await generateDocument(entries, {
      config: { document: { info }, diagnostics: { "record-shadowed": "off" } },
      failures,
      shadowed,
    });

    expect(silenced.diagnostics.map(({ code }) => code)).not.toContain("record-shadowed");
  });
});

describe("formatReport", () => {
  it("lists the load failures, then the warning and error diagnostics, leaving out info", () => {
    const failures = [{ route: "/db", method: "GET", message: "DATABASE_URL is not set" }];
    const diagnostics = [
      { code: "missing-response", severity: "info", message: "GET /a has no response" },
      { code: "undocumented-route", severity: "warning", message: "* /b is undocumented" },
    ] as const;

    expect(formatReport({ diagnostics, failures })).toBe(
      [
        "error load-failed GET /db: DATABASE_URL is not set",
        "warning undocumented-route * /b is undocumented",
      ].join("\n"),
    );
  });

  it("reports nothing without failures, warnings or errors", () => {
    const diagnostics = [
      { code: "missing-response", severity: "info", message: "GET /a has no response" },
    ] as const;

    expect(formatReport({ diagnostics, failures: [] })).toBe(undefined);
  });
});

describe("resolveConfig", () => {
  it("merges the config file over the inline options", () => {
    const jsonSchema = { valibot: () => undefined };

    const config = resolveConfig(
      {
        document: { info: { title: "Inline", version: "1.0.0" } },
        diagnostics: { "undocumented-route": "warning" },
      },
      {
        files: [
          {
            document: { info: { title: "File", version: "2.0.0" } },
            diagnostics: { "missing-response": "off" },
            jsonSchema,
          },
        ],
      },
    );

    expect(config).toEqual({
      document: { info: { title: "File", version: "2.0.0" } },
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

/** Creates the loader of a route file serving {@link getOnly} on `route` for `method`. */
function createFileLoader(route: string, method: string): RouteLoader {
  return { route, method, load: async () => ({ default: getOnly }) };
}

/** Creates the loader of a `routeTools.register` record serving `routes` under `prefix`. */
function createRecordLoader(
  prefix: string,
  routes: Parameters<typeof defineEndpoints>[0],
): RouteLoader {
  return {
    route: `${prefix === "/" ? "" : prefix}/**`,
    method: "",
    record: prefix,
    load: async () => ({
      default: new H3().register(defineEndpoints({ [prefix]: defineEndpoints(routes) })),
    }),
  };
}

/** Lists the operations of a GET and POST record under `/api` that `other` shadows. */
async function listShadowedBy(other: RouteLoader): Promise<string[]> {
  const record = createRecordLoader("/api", { "/": getAndPost, "/projects": getAndPost });

  const { shadowed } = await loadEntries([record, other]);

  return shadowed.map(({ route, method }) => `${method} ${route}`);
}

/** Labels each entry `<method> <route>`, `*` standing for every method. */
function toRouteLabels(entries: readonly { route: string; method?: string }[]): string[] {
  return entries.map(({ route, method }) => `${method || "*"} ${route}`);
}
