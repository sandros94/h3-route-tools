import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Nitro } from "nitro/types";
import { describe, expect, it, vi } from "vitest";

import routeTools, {
  moduleHandlers,
  routeToolsServer,
  typedRoutes,
  writeRouteTypes,
} from "../../src/nitro/index.ts";
import { getDocumentHandlers } from "../../src/nitro/openapi.ts";
import type { RouteToolsOptions } from "../../src/nitro/options.ts";
import { registeredRecords, setupRegister } from "../../src/nitro/register.ts";
import { resolveTypesFiles } from "../../src/nitro/typegen.ts";

const fixtureDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const apiRecord: RouteToolsOptions = { register: [{ route: "/api", handler: "./lib/api.ts" }] };

describe("routeTools", () => {
  it("writes the route types before each build and after each scan, logging the files it changed", async () => {
    const { nitro, hooks } = createStubNitro();
    const { declarations } = resolveTypesFiles({ buildDir: nitro.options.buildDir });
    const debug = vi.spyOn(nitro.logger, "debug");

    await routeTools.setup!(nitro);
    await hooks.get("build:before")!();
    await hooks.get("compiled")!();

    expect([...hooks.keys()]).toEqual(["build:before", "compiled"]);
    expect(debug.mock.calls).toEqual([[`[route-tools] wrote ${declarations}`]]);
  });

  it("writes no route types in nitro's prerenderer", async () => {
    const { nitro, hooks } = createStubNitro({ preset: "nitro-prerender" });

    await routeTools.setup!(nitro);

    expect([...hooks.keys()]).toEqual([]);
  });
});

describe("routeToolsServer", () => {
  it("serves the registered records and the OpenAPI document without writing the route types", async () => {
    const { nitro, hooks } = createStubNitro({ routeTools: { ...apiRecord, openapi: {} } });

    await routeToolsServer.setup!(nitro);

    expect(nitro.options.handlers).toEqual([
      { route: "/api/**", handler: "#route-tools/register/0", lazy: true },
    ]);
    expect(nitro.options.prerender.routes).toEqual(["/_openapi.json"]);
    expect([...hooks.keys()]).toEqual(["prerender:generate", "prerender:done"]);
  });
});

describe("moduleHandlers", () => {
  it("lists the document handlers and the virtual modules of the registered records", () => {
    const { nitro } = createStubNitro({ routeTools: apiRecord });
    const { jit, prerender } = getDocumentHandlers();

    expect(moduleHandlers(nitro)).toEqual([jit, prerender, "#route-tools/register/0"]);
  });
});

describe("typedRoutes", () => {
  it("leaves out the handlers of registered records and of the OpenAPI document", () => {
    const documentHandlers = getDocumentHandlers();
    const { nitro } = createStubNitro({ routeTools: apiRecord });
    setupRegister(nitro, registeredRecords(nitro));
    setRoutes(nitro, [
      ...nitro.options.handlers.map(({ route, method, ...data }) => ({
        route,
        method: method ?? "",
        data,
      })),
      { route: "/_openapi.json", method: "get", data: { handler: documentHandlers.jit } },
      { route: "/_openapi.json", method: "get", data: { handler: documentHandlers.prerender } },
      { route: "/notes", method: "", data: { handler: "/app/notes.ts" } },
    ]);

    expect(nitro.options.handlers.map(({ route }) => route)).toEqual(["/api/**"]);
    expect(typedRoutes(nitro)).toEqual([{ route: "/notes", method: "", handler: "/app/notes.ts" }]);
  });
});

describe("writeRouteTypes", () => {
  it("writes the types of the routes nitro serves and of the records it registers", async () => {
    const handler = join(fixtureDir, "server/routes/notes/index.get.ts");
    const { nitro } = createStubNitro({ routeTools: apiRecord });
    const { declarations, checks } = resolveTypesFiles({ buildDir: nitro.options.buildDir });
    setRoutes(nitro, [{ route: "/notes", method: "get", data: { handler } }]);

    const changed = await writeRouteTypes(nitro);
    const source = await readFile(declarations, "utf8");

    expect(changed).toEqual([declarations, checks]);
    expect(source).toContain(`"/notes": {\n    "GET": typeof import(`);
    expect(source).toContain(`RegisteredRoutes<"/api", typeof import(`);
  });
});

/**
 * Creates a nitro stub of the fixture app with a temp build dir, recording the hooks a module adds
 * by name.
 */
function createStubNitro({
  preset = "node",
  routeTools = {},
}: { preset?: string; routeTools?: RouteToolsOptions } = {}) {
  const hooks = new Map<string, () => Promise<void>>();

  const nitro = {
    options: {
      rootDir: fixtureDir,
      buildDir: join(mkdtempSync(join(tmpdir(), "route-tools-module-")), ".nitro"),
      preset,
      dev: false,
      baseURL: "/",
      scanDirs: [],
      experimental: {},
      prerender: {},
      virtual: {},
      handlers: [],
      routeTools,
    },
    routing: { routes: { routes: [] } },
    hooks: { hook: (name: string, hook: () => Promise<void>) => hooks.set(name, hook) },
    logger: { debug: () => {} },
  } as unknown as Nitro;

  return { nitro, hooks };
}

/** Sets the synced route table of a nitro stub. */
function setRoutes(
  nitro: Nitro,
  routes: { route: string; method: string; data: Record<string, unknown> }[],
) {
  (nitro.routing.routes as unknown as { routes: typeof routes }).routes = routes;
}
