import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import {
  getDocumentHandlers,
  resolveDocumentTarget,
  shouldFail,
  resolveInlineConfig,
  resolveConfigFiles,
  setupOpenAPI,
} from "../../src/nitro/openapi.ts";
import { resolveOptions } from "../../src/nitro/options.ts";

const nitro = (options: { dev?: boolean; builder?: string | false; preset?: string }) =>
  ({ options: { dev: false, builder: "rolldown", preset: "node-server", ...options } }) as Nitro;

describe("resolveDocumentTarget", () => {
  it("prerenders in a build with the mode build, whichever the builder", () => {
    expect(resolveDocumentTarget(nitro({ builder: "vite" }), { mode: "build" })).toBe("static");
  });

  it("generates on request with auto when nitro serves the sources without a build", () => {
    expect(
      resolveDocumentTarget(nitro({ builder: false, preset: "nitro-serve" }), { mode: "auto" }),
    ).toBe("jit");
    expect(() =>
      resolveDocumentTarget(nitro({ builder: false, preset: "nitro-serve" }), { mode: "build" }),
    ).toThrow("routeTools.openapi.mode is `build`");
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
  const runtimeDir = dirname(getDocumentHandlers().jit);

  it("keeps the runtime handlers in the bundle nitro builds", () => {
    expect(setup().noExternals).toEqual([runtimeDir]);
    expect(setup([/^pkg/]).noExternals).toEqual([/^pkg/, runtimeDir]);
    expect(setup(true).noExternals).toBe(true);
  });
});

describe("shouldFail", () => {
  const warning = { code: "method-unresolved", severity: "warning", message: "" } as const;
  const error = { code: "component-conflict", severity: "error", message: "" } as const;
  const failure = { route: "/x", method: "GET", message: "boom" };

  it("fails on errors and load failures, on warnings with warn, never with never", () => {
    expect(shouldFail({ diagnostics: [warning], failures: [] }, { failOn: "error" })).toBe(false);
    expect(shouldFail({ diagnostics: [error], failures: [] }, { failOn: "error" })).toBe(true);
    expect(shouldFail({ diagnostics: [], failures: [failure] }, { failOn: "error" })).toBe(true);
    expect(shouldFail({ diagnostics: [warning], failures: [] }, { failOn: "warn" })).toBe(true);
    expect(shouldFail({ diagnostics: [error], failures: [failure] }, { failOn: "never" })).toBe(
      false,
    );
  });
});

describe("resolveConfigFiles", () => {
  const root = mkdtempSync(join(tmpdir(), "route-tools-config-"));
  for (const [dir, file] of [
    ["app/server", "openapi.config.ts"],
    ["layer/server", "openapi.config.mjs"],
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
    expect(resolveConfigFiles(at(["app/server", "empty/server", "layer/server"]))).toEqual([
      join(root, "app/server/openapi.config.ts"),
      join(root, "layer/server/openapi.config.mjs"),
    ]);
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
