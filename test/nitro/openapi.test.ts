import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Nitro, PrerenderRoute } from "nitro/types";
import { describe, expect, it, vi } from "vitest";

import {
  getDocumentHandlers,
  resolveConfigFiles,
  resolveDocumentTarget,
  resolveInlineConfig,
  setupOpenAPI,
  shouldFail,
} from "../../src/nitro/openapi.ts";
import { resolveOptions } from "../../src/nitro/options.ts";
import type { ResolvedOpenAPIOptions, RouteToolsOpenAPIOptions } from "../../src/nitro/options.ts";

describe("setupOpenAPI", () => {
  it("keeps the runtime handlers in the bundle nitro builds", () => {
    const runtimeDir = dirname(getDocumentHandlers().jit);

    expect(setupDevNitro().options.noExternals).toEqual([runtimeDir]);
    expect(setupDevNitro({ noExternals: [/^pkg/] }).options.noExternals).toEqual([
      /^pkg/,
      runtimeDir,
    ]);
    expect(setupDevNitro({ noExternals: true }).options.noExternals).toBe(true);
  });

  it("serves the document on its route by the jit handler, from the virtual modules of the routes and the config", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "route-tools-openapi-"));

    for (const file of ["openapi.config.ts", "api.ts"]) {
      writeFileSync(join(workDir, file), "export default {};\n");
    }

    const routes = [
      { route: "/notes", method: "get", data: { handler: "/app/notes.get.ts" } },
      { route: "/doc", method: "get", data: { handler: getDocumentHandlers().jit } },
    ];

    const nitro = setupDevNitro({
      rootDir: workDir,
      baseURL: "/base/",
      routeTools: { register: [{ route: "/api", handler: "./api.ts" }] },
      routes,
    });

    expect(nitro.options.handlers).toEqual([
      { route: "/_openapi.json", method: "GET", handler: getDocumentHandlers().jit, lazy: true },
    ]);
    expect(await renderVirtual(nitro, "#route-tools/openapi-routes")).toBe(
      `export default [
  { route: "/notes", method: "GET", base: "/base", load: () => import("/app/notes.get.ts") },
  { route: "/api/**", method: "", base: "", record: "/api", load: () => import("#route-tools/register/0").then(({ app }) => ({ default: app })) },
];
`,
    );
    expect(await renderVirtual(nitro, "#route-tools/openapi-config")).toBe(
      `import file0 from ${JSON.stringify(join(workDir, "openapi.config.ts"))};
export const inline = {"document":{"servers":[{"url":"/base"}]},"diagnostics":{}};
export const files = [file0];
`,
    );
  });

  it("refuses to serve a second document next to nitro's own", () => {
    const nitro = createStubNitro({ experimental: { openAPI: true } });

    expect(() => setupOpenAPI(nitro, resolveOpenAPI())).toThrow(
      "routeTools.openapi and nitro's experimental.openAPI both serve an OpenAPI document: disable one of them",
    );
  });

  describe("in a build prerendering the document", () => {
    it("prerenders the route, serving the document without its diagnostics", () => {
      const { nitro, hooks } = setupStaticNitro();
      const route = createPrerenderRoute({
        document: { openapi: "3.2.0" },
        diagnostics: [],
        failures: [],
      });

      hooks.get("prerender:generate")!(route);
      hooks.get("prerender:done")!({ failedRoutes: [] });

      expect(nitro.options.prerender.routes).toEqual(["/_openapi.json"]);
      expect(route.contents).toBe('{"openapi":"3.2.0"}');
    });

    it("leaves the other routes and the failed ones as they are", () => {
      const { hooks } = setupStaticNitro();
      const other = { ...createPrerenderRoute({}), route: "/other" };
      const failed = { ...createPrerenderRoute({}), error: new Error("boom") };
      const empty = { ...createPrerenderRoute({}), contents: undefined };

      for (const route of [other, failed, empty]) hooks.get("prerender:generate")!(route);

      expect([other.contents, failed.contents, empty.contents]).toEqual(["{}", "{}", undefined]);
      expect(() => hooks.get("prerender:done")!({ failedRoutes: [] })).toThrow(
        "[route-tools] /_openapi.json was not prerendered",
      );
    });

    it("fails the build when prerendering the route failed", () => {
      const { hooks } = setupStaticNitro();
      const failedRoutes = [{ route: "/_openapi.json", error: new Error("boom") }];

      expect(() => hooks.get("prerender:done")!({ failedRoutes })).toThrow(
        "[route-tools] prerendering /_openapi.json failed: boom",
      );
    });

    it("logs the report and fails the build as failOn says", () => {
      const report = "warning method-unresolved GET /x: unresolved";
      const diagnostics = [{ code: "method-unresolved", severity: "warning", message: "" }];
      const prerendered = { document: {}, diagnostics, failures: [], report };
      const warned = setupStaticNitro();
      const failing = setupStaticNitro({ failOn: "warn" });

      for (const { hooks } of [warned, failing]) {
        hooks.get("prerender:generate")!(createPrerenderRoute(prerendered));
      }

      warned.hooks.get("prerender:done")!({ failedRoutes: [] });

      expect(warned.warn.mock.calls).toEqual([[`[route-tools] /_openapi.json:\n${report}`]]);
      expect(() => failing.hooks.get("prerender:done")!({ failedRoutes: [] })).toThrow(
        "[route-tools] the OpenAPI document /_openapi.json has warnings or errors (routeTools.openapi.failOn: warn)",
      );
    });

    it("fails the build on errors by default", () => {
      const diagnostics = [{ code: "component-conflict", severity: "error", message: "" }];
      const { hooks } = setupStaticNitro();
      hooks.get("prerender:generate")!(
        createPrerenderRoute({ document: {}, diagnostics, failures: [] }),
      );

      expect(() => hooks.get("prerender:done")!({ failedRoutes: [] })).toThrow(
        "[route-tools] the OpenAPI document /_openapi.json has errors (routeTools.openapi.failOn: error)",
      );
    });
  });
});

describe("getDocumentHandlers", () => {
  it("points at the runtime handlers next to the module, with its extension", () => {
    const { jit, prerender } = getDocumentHandlers();

    expect(jit).toMatch(/\/src\/nitro\/runtime\/jit\.ts$/);
    expect(prerender).toMatch(/\/src\/nitro\/runtime\/prerender\.ts$/);
  });
});

describe("resolveDocumentTarget", () => {
  it("prerenders in a build with the mode build, whichever the builder", () => {
    expect(resolveDocumentTarget(createStubNitro({ builder: "vite" }), { mode: "build" })).toBe(
      "static",
    );
  });

  it("prerenders in a build with auto, and generates on request with jit or in dev", () => {
    expect(resolveDocumentTarget(createStubNitro(), { mode: "auto" })).toBe("static");
    expect(resolveDocumentTarget(createStubNitro(), { mode: "jit" })).toBe("jit");
    expect(resolveDocumentTarget(createStubNitro({ dev: true }), { mode: "build" })).toBe("jit");
  });

  it("answers the prerenderer of a build by the prerender handler", () => {
    const nitro = createStubNitro({ preset: "nitro-prerender" });

    expect(resolveDocumentTarget(nitro, { mode: "jit" })).toBe("prerender");
  });

  it("generates on request with auto when nitro serves the sources without a build", () => {
    const nitro = createStubNitro({ builder: false, preset: "nitro-serve" });

    expect(resolveDocumentTarget(nitro, { mode: "auto" })).toBe("jit");
    expect(() => resolveDocumentTarget(nitro, { mode: "build" })).toThrow(
      "routeTools.openapi.mode is `build`",
    );
  });
});

describe("resolveConfigFiles", () => {
  it("finds the config file of every scan dir, in their order", () => {
    const workDir = mkdtempSync(join(tmpdir(), "route-tools-config-"));

    for (const [dir, file] of [
      ["app/server", "openapi.config.ts"],
      ["layer/server", "openapi.config.mjs"],
    ] as const) {
      mkdirSync(join(workDir, dir), { recursive: true });
      writeFileSync(join(workDir, dir, file), "export default {};\n");
    }

    mkdirSync(join(workDir, "empty/server"), { recursive: true });
    const scanDirs = ["app/server", "empty/server", "layer/server"].map((dir) =>
      join(workDir, dir),
    );
    const nitro = { options: { rootDir: join(workDir, "app"), scanDirs } } as Nitro;

    expect(resolveConfigFiles(nitro)).toEqual([
      join(workDir, "app/server/openapi.config.ts"),
      join(workDir, "layer/server/openapi.config.mjs"),
    ]);
  });

  it("finds the config file of the root dir without scan dirs", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "route-tools-config-"));
    writeFileSync(join(rootDir, "openapi.config.js"), "export default {};\n");
    const nitro = { options: { rootDir, scanDirs: [] as string[] } } as Nitro;

    expect(resolveConfigFiles(nitro)).toEqual([join(rootDir, "openapi.config.js")]);
  });
});

describe("shouldFail", () => {
  it("fails on errors and load failures, on warnings with warn, never with never", () => {
    const info = { code: "missing-response", severity: "info", message: "" } as const;
    const warning = { code: "method-unresolved", severity: "warning", message: "" } as const;
    const error = { code: "component-conflict", severity: "error", message: "" } as const;
    const failure = { route: "/x", method: "GET", message: "boom" };

    expect(shouldFail({ diagnostics: [warning], failures: [] }, { failOn: "error" })).toBe(false);
    expect(shouldFail({ diagnostics: [error], failures: [] }, { failOn: "error" })).toBe(true);
    expect(shouldFail({ diagnostics: [info, error], failures: [] }, { failOn: "error" })).toBe(
      true,
    );
    expect(shouldFail({ diagnostics: [], failures: [failure] }, { failOn: "error" })).toBe(true);
    expect(shouldFail({ diagnostics: [warning], failures: [] }, { failOn: "warn" })).toBe(true);
    expect(shouldFail({ diagnostics: [error], failures: [] }, { failOn: "warn" })).toBe(true);
    expect(shouldFail({ diagnostics: [info], failures: [] }, { failOn: "warn" })).toBe(false);
    expect(shouldFail({ diagnostics: [error], failures: [failure] }, { failOn: "never" })).toBe(
      false,
    );
  });
});

describe("resolveInlineConfig", () => {
  it("keeps the servers the document sets and the severity of each diagnostic code", () => {
    const servers = [{ url: "https://api.example.com" }];
    const diagnostics = { "undocumented-route": "warning", "missing-response": "off" } as const;

    expect(
      resolveInlineConfig({ document: { servers }, diagnostics }, { baseURL: "/base/" }),
    ).toEqual({
      document: { servers },
      diagnostics,
    });
  });

  it("serves the document from nitro's base URL, without its trailing slashes", () => {
    const document = { info: { title: "Notes", version: "1.0.0" } };

    expect(resolveInlineConfig({ document, diagnostics: {} }, { baseURL: "/base//" })).toEqual({
      document: { servers: [{ url: "/base" }], ...document },
      diagnostics: {},
    });
    expect(resolveInlineConfig({ document, diagnostics: {} }, { baseURL: "/" })).toEqual({
      document,
      diagnostics: {},
    });
  });
});

/** Creates a nitro stub of a production build with the rolldown builder, under `options`. */
function createStubNitro(options: Record<string, unknown> = {}): Nitro {
  return {
    options: { dev: false, builder: "rolldown", preset: "node-server", ...options },
  } as unknown as Nitro;
}

/** Resolves the OpenAPI options of `routeTools.openapi`. */
function resolveOpenAPI(openapi: RouteToolsOpenAPIOptions = {}): ResolvedOpenAPIOptions {
  const resolved = resolveOptions({ openapi }).openapi;
  if (!resolved) throw new Error("openapi is enabled");
  return resolved;
}

/** Sets OpenAPI up on a nitro dev stub, under `options` and with the synced route table `routes`. */
function setupDevNitro({
  routes = [],
  ...options
}: { routes?: object[]; [option: string]: unknown } = {}): Nitro {
  const nitro = {
    options: {
      dev: true,
      preset: "nitro-dev",
      rootDir: "/app",
      baseURL: "/",
      scanDirs: [],
      experimental: {},
      virtual: {},
      handlers: [],
      ...options,
    },
    routing: { routes: { routes } },
  } as unknown as Nitro;

  setupOpenAPI(nitro, resolveOpenAPI());

  return nitro;
}

/** Sets OpenAPI up on a nitro build stub prerendering the document, recording its hooks by name. */
function setupStaticNitro(openapi: RouteToolsOpenAPIOptions = {}) {
  const hooks = new Map<string, (payload: any) => unknown>();
  const warn = vi.fn<(message: string) => void>();
  const nitro = {
    options: { dev: false, preset: "node-server", experimental: {}, prerender: {} },
    hooks: { hook: (name: string, hook: (payload: any) => unknown) => hooks.set(name, hook) },
    logger: { warn },
  } as unknown as Nitro;

  setupOpenAPI(nitro, resolveOpenAPI(openapi));

  return { nitro, hooks, warn };
}

/** Creates the prerendered route of the document, answering `body` as the prerender handler does. */
function createPrerenderRoute(body: object): PrerenderRoute {
  return { route: "/_openapi.json", contents: JSON.stringify(body) } as PrerenderRoute;
}

/** Renders the source of a virtual module of nitro. */
async function renderVirtual(nitro: Nitro, id: string): Promise<string> {
  const render = nitro.options.virtual[id];
  return typeof render === "function" ? render() : (render ?? "");
}
