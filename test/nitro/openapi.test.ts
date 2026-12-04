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

describe("resolveDocumentTarget", () => {
  it("prerenders in a build with the mode build, whichever the builder", () => {
    expect(resolveDocumentTarget(createStubNitro({ builder: "vite" }), { mode: "build" })).toBe(
      "static",
    );
  });

  it("generates on request with auto when nitro serves the sources without a build", () => {
    const nitro = createStubNitro({ builder: false, preset: "nitro-serve" });

    expect(resolveDocumentTarget(nitro, { mode: "auto" })).toBe("jit");
    expect(() => resolveDocumentTarget(nitro, { mode: "build" })).toThrow(
      "routeTools.openapi.mode is `build`",
    );
  });
});

describe("setupOpenAPI", () => {
  it("keeps the runtime handlers in the bundle nitro builds", () => {
    const runtimeDir = dirname(getDocumentHandlers().jit);

    expect(setupDevOptions().noExternals).toEqual([runtimeDir]);
    expect(setupDevOptions([/^pkg/]).noExternals).toEqual([/^pkg/, runtimeDir]);
    expect(setupDevOptions(true).noExternals).toBe(true);
  });
});

describe("shouldFail", () => {
  it("fails on errors and load failures, on warnings with warn, never with never", () => {
    const warning = { code: "method-unresolved", severity: "warning", message: "" } as const;
    const error = { code: "component-conflict", severity: "error", message: "" } as const;
    const failure = { route: "/x", method: "GET", message: "boom" };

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

/** Creates a nitro stub of a production build with the rolldown builder, under `options`. */
function createStubNitro(options: { builder?: string | false; preset?: string }): Nitro {
  return {
    options: { dev: false, builder: "rolldown", preset: "node-server", ...options },
  } as Nitro;
}

/** Sets OpenAPI up on a nitro dev stub holding `noExternals`, returning its options. */
function setupDevOptions(noExternals?: boolean | (string | RegExp)[]) {
  const { openapi } = resolveOptions({ openapi: {} });
  if (!openapi) throw new Error("openapi is enabled");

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
  setupOpenAPI({ options } as unknown as Nitro, openapi);

  return options;
}
