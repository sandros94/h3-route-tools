import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import {
  documentHandlers,
  documentTarget,
  fails,
  inlineConfig,
  resolveConfigFiles,
  setupOpenAPI,
} from "../../src/nitro/openapi.ts";
import { resolveOptions } from "../../src/nitro/options.ts";

const nitro = (options: { dev?: boolean; builder?: string | false; preset?: string }) =>
  ({ options: { dev: false, builder: "rolldown", preset: "node-server", ...options } }) as Nitro;

describe("documentTarget", () => {
  it("generates on request in dev and with jit", () => {
    expect(documentTarget(nitro({ dev: true }), { mode: "build" })).toBe("jit");
    expect(documentTarget(nitro({}), { mode: "jit" })).toBe("jit");
  });

  it("prerenders in a build with auto and build", () => {
    expect(documentTarget(nitro({}), { mode: "auto" })).toBe("static");
    expect(documentTarget(nitro({ builder: "vite" }), { mode: "build" })).toBe("static");
  });

  it("generates on request with auto when nitro serves the sources without a build", () => {
    expect(documentTarget(nitro({ builder: false, preset: "nitro-serve" }), { mode: "auto" })).toBe(
      "jit",
    );
    expect(() =>
      documentTarget(nitro({ builder: false, preset: "nitro-serve" }), { mode: "build" }),
    ).toThrow("routeTools.openapi.mode is `build`");
  });

  it("answers the prerenderer in its nitro instance", () => {
    expect(
      documentTarget(nitro({ preset: "nitro-prerender", builder: false }), { mode: "auto" }),
    ).toBe("prerender");
  });
});

describe("setupOpenAPI", () => {
  const setup = (noExternals?: boolean | (string | RegExp)[]) => {
    const options = {
      dev: true,
      preset: "nitro-dev",
      rootDir: "/app",
      baseURL: "/",
      scanDirs: [],
      experimental: {},
      virtual: {},
      handlers: [],
      noExternals,
    };
    const { openapi } = resolveOptions({ openapi: {} });
    if (!openapi) throw new Error("openapi is enabled");
    setupOpenAPI({ options } as unknown as Nitro, openapi);
    return options;
  };
  const runtimeDir = dirname(documentHandlers().jit);

  it("keeps the runtime handlers in the bundle nitro builds", () => {
    expect(setup().noExternals).toEqual([runtimeDir]);
    expect(setup([/^pkg/]).noExternals).toEqual([/^pkg/, runtimeDir]);
    expect(setup(true).noExternals).toBe(true);
    expect(setup().handlers).toEqual([
      { route: "/_openapi.json", method: "GET", handler: documentHandlers().jit, lazy: true },
    ]);
  });
});

describe("fails", () => {
  const warning = { code: "method-unresolved", severity: "warning", message: "" } as const;
  const error = { code: "component-conflict", severity: "error", message: "" } as const;
  const failure = { route: "/x", method: "GET", message: "boom" };

  it("fails on errors and load failures, on warnings with warn, never with never", () => {
    expect(fails({ diagnostics: [warning], failures: [] }, { failOn: "error" })).toBe(false);
    expect(fails({ diagnostics: [error], failures: [] }, { failOn: "error" })).toBe(true);
    expect(fails({ diagnostics: [], failures: [failure] }, { failOn: "error" })).toBe(true);
    expect(fails({ diagnostics: [warning], failures: [] }, { failOn: "warn" })).toBe(true);
    expect(fails({ diagnostics: [error], failures: [failure] }, { failOn: "never" })).toBe(false);
  });
});

describe("resolveConfigFiles", () => {
  const root = mkdtempSync(join(tmpdir(), "route-tools-config-"));
  for (const [dir, file] of [
    ["app/server", "openapi.config.ts"],
    ["layer/server", "openapi.config.mjs"],
    ["custom", "docs.config.ts"],
  ] as const) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, file), "export default {};\n");
  }
  mkdirSync(join(root, "empty/server"), { recursive: true });
  const at = (scanDirs: string[]) =>
    ({
      options: { rootDir: join(root, "app"), scanDirs: scanDirs.map((dir) => join(root, dir)) },
    }) as Nitro;

  it("finds the config file of every scan dir, in their order", () => {
    expect(
      resolveConfigFiles(at(["app/server", "empty/server", "layer/server"]), { config: undefined }),
    ).toEqual([
      join(root, "app/server/openapi.config.ts"),
      join(root, "layer/server/openapi.config.mjs"),
    ]);
  });

  it("takes an explicit config file alone, refusing one that does not exist", () => {
    expect(resolveConfigFiles(at(["app/server"]), { config: "../custom/docs.config" })).toEqual([
      join(root, "custom/docs.config.ts"),
    ]);
    expect(() => resolveConfigFiles(at(["app/server"]), { config: "./nope.ts" })).toThrow(
      "routeTools.openapi.config: ./nope.ts does not exist",
    );
  });
});

describe("inlineConfig", () => {
  const openapi = { document: { info: { title: "Notes", version: "1.0.0" } }, undocumented: false };

  it("serves the paths from nitro's base URL, as nitro's own document does", () => {
    expect(inlineConfig(openapi, { baseURL: "/base/" })).toEqual({
      document: { servers: [{ url: "/base" }], info: { title: "Notes", version: "1.0.0" } },
      diagnostics: {},
    });
    expect(inlineConfig(openapi, { baseURL: "/" }).document).toEqual(openapi.document);
  });

  it("keeps the servers the document sets", () => {
    const servers = [{ url: "https://api.example.com" }];
    expect(
      inlineConfig({ document: { servers }, undocumented: true }, { baseURL: "/base/" }),
    ).toEqual({ document: { servers }, diagnostics: { "undocumented-route": "warning" } });
  });
});
