import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import type { PrerenderRoute } from "nitro/types";
import { dirname, join } from "pathe";
import { describe, expect, it } from "vitest";

import {
  getDocumentHandlers,
  resolveConfigFiles,
  resolveInlineConfig,
  shouldFail,
} from "../../src/nitro/openapi.ts";
import { createFixture } from "./harness.ts";

describe("setupOpenAPI", () => {
  describe("in dev", async () => {
    const [bundled, withNoExternals, withoutExternals] = await Promise.all([
      createFixture({ dev: true }),
      createFixture({ dev: true, noExternals: [/^pkg/] }),
      createFixture({ dev: true, noExternals: true }),
    ]);

    it("keeps the runtime handlers in the bundle nitro builds", () => {
      const runtimeDir = dirname(getDocumentHandlers().jit);

      expect(bundled.options.noExternals).toEqual([runtimeDir]);
      expect(withNoExternals.options.noExternals).toEqual([/^pkg/, runtimeDir]);
      expect(withoutExternals.options.noExternals).toBe(true);
    });
  });

  it("refuses to serve a second document next to nitro's own, which nitro rejects at setup", async () => {
    await expect(createFixture({ experimental: { openAPI: true } })).rejects.toThrow(
      new TypeError(
        "routeTools.openapi and nitro's experimental.openAPI both serve an OpenAPI document: disable one of them",
      ),
    );
  });

  describe("in a build prerendering the document", async () => {
    const nitro = await createFixture();

    it("leaves the other routes and the failed ones as they are, failing the build without the document", async () => {
      const other = { ...createPrerenderRoute({}), route: "/other" };
      const failed = { ...createPrerenderRoute({}), error: new Error("boom") };

      for (const route of [other, failed])
        await nitro.hooks.callHook("prerender:generate", route, nitro);

      expect([other.contents, failed.contents]).toEqual(["{}", "{}"]);
      await expect(
        nitro.hooks.callHook("prerender:done", { prerenderedRoutes: [other], failedRoutes: [] }),
      ).rejects.toThrow("[route-tools] /_openapi.json was not prerendered");
    });

    it("fails the build when prerendering the route failed", async () => {
      const failed = { ...createPrerenderRoute({}), error: new Error("boom") };

      await expect(
        nitro.hooks.callHook("prerender:done", { prerenderedRoutes: [], failedRoutes: [failed] }),
      ).rejects.toThrow("[route-tools] prerendering /_openapi.json failed: boom");
    });
  });
});

describe("resolveDocumentTarget", () => {
  describe("with the mode build", async () => {
    const nitro = await createFixture({
      builder: "vite",
      routeTools: { openapi: { mode: "build" } },
    });

    it("prerenders the document in a build, whichever the builder", () => {
      expect(nitro.options.prerender.routes).toEqual(["/_openapi.json"]);
    });
  });

  describe("when nitro serves the sources without a build", async () => {
    const nitro = await createFixture({ builder: false });

    it("generates the document on request with auto, refusing the mode build", async () => {
      expect(nitro.options.handlers).toContainEqual({
        route: "/_openapi.json",
        method: "GET",
        handler: getDocumentHandlers().jit,
        lazy: true,
      });
      expect(nitro.options.prerender.routes).toEqual([]);
      await expect(
        createFixture({ builder: false, routeTools: { openapi: { mode: "build" } } }),
      ).rejects.toThrow(
        new TypeError(
          "routeTools.openapi.mode is `build`, which prerenders the document during `nitro build`, but nitro runs the sources without a build: use `nitro build`, or the mode `auto` or `jit`",
        ),
      );
    });
  });
});

describe("resolveConfigFiles", () => {
  describe("with scan dirs", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "route-tools-config-"));

    for (const [dir, file] of [
      ["app/server", "openapi.config.ts"],
      ["layer/server", "openapi.config.mjs"],
    ] as const) {
      mkdirSync(join(workDir, dir), { recursive: true });
      writeFileSync(join(workDir, dir, file), "export default {};\n");
    }
    mkdirSync(join(workDir, "empty/server"), { recursive: true });

    const nitro = await createFixture(
      { serverDir: "server", scanDirs: ["../empty/server", "../layer/server"] },
      { rootDir: join(workDir, "app") },
    );

    it("finds the config file of every scan dir, in their order", () => {
      expect(resolveConfigFiles(nitro)).toEqual([
        join(workDir, "app/server/openapi.config.ts"),
        join(workDir, "layer/server/openapi.config.mjs"),
      ]);
    });
  });

  describe("without scan dirs", async () => {
    const rootDir = mkdtempSync(join(tmpdir(), "route-tools-config-"));
    writeFileSync(join(rootDir, "openapi.config.js"), "export default {};\n");

    const nitro = await createFixture({}, { rootDir });

    it("finds the config file of the root dir", () => {
      expect(resolveConfigFiles(nitro)).toEqual([join(rootDir, "openapi.config.js")]);
    });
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
});

/** Creates the prerendered route of the document, answering `body` as the prerender handler does. */
function createPrerenderRoute(body: object): PrerenderRoute {
  return { route: "/_openapi.json", contents: JSON.stringify(body) } as PrerenderRoute;
}
