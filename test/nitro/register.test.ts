import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import {
  resolveRegisteredRecords,
  renderRecordHandler,
  resolveRecords,
  setupRegister,
  toRecordRoute,
} from "../../src/nitro/register.ts";
import type { RegisteredRecord } from "../../src/nitro/register.ts";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const fixtureDir = join(rootDir, "test/nitro/fixtures/app");
const fixtureLibDir = join(fixtureDir, "lib");
const apiRecord: RegisteredRecord = {
  route: "/api",
  handler: "./lib/api.ts",
  specifier: "/app/lib/api.ts",
  module: "#route-tools/register/0",
};

describe("resolveRegisteredRecords", () => {
  it("resolves the records of the routeTools option of nitro", () => {
    const nitro = {
      options: {
        rootDir: fixtureDir,
        routeTools: { register: [{ route: "/api/", handler: "./lib/api.ts" }] },
      },
    } as unknown as Nitro;

    expect(resolveRegisteredRecords(nitro)).toEqual([
      {
        route: "/api",
        handler: "./lib/api.ts",
        specifier: join(fixtureLibDir, "api.ts"),
        module: "#route-tools/register/0",
      },
    ]);
  });
});

describe("resolveRecords", () => {
  it("resolves paths against the root dir, extensions and aliases included", () => {
    const specifier = join(fixtureLibDir, "api.ts");

    expect(resolveRecord("./test/nitro/fixtures/app/lib/api.ts")).toEqual({
      route: "/api",
      handler: "./test/nitro/fixtures/app/lib/api.ts",
      specifier,
      module: "#route-tools/register/0",
    });
    expect(resolveRecord("./test/nitro/fixtures/app/lib/api")?.specifier).toBe(specifier);
    expect(resolveRecord(specifier)?.specifier).toBe(specifier);
    expect(resolveRecord("#fixtures/api.ts")?.specifier).toBe(specifier);
  });

  it("tries the extensions of the modules nitro loads on a path without one", () => {
    const workDir = mkdtempSync(join(tmpdir(), "route-tools-register-"));
    for (const file of ["typed.mts", "module.mjs"]) {
      writeFileSync(join(workDir, file), "export default {};\n");
    }

    const records = resolveRecords(
      [
        { route: "/typed", handler: "./typed" },
        { route: "/module", handler: "./module" },
      ],
      { rootDir: workDir },
    );

    expect(records.map(({ specifier }) => specifier)).toEqual([
      join(workDir, "typed.mts"),
      join(workDir, "module.mjs"),
    ]);
  });

  it("keeps a package specifier that resolves from the root dir", () => {
    expect(resolveRecord("h3-route-tools")?.specifier).toBe("h3-route-tools");
  });

  it("refuses a handler that does not resolve, hinting at a path a package specifier names", () => {
    expect(() => resolveRecord("./test/nitro/fixtures/nope.ts")).toThrow(
      new Error(
        `routeTools.register[0].handler: './test/nitro/fixtures/nope.ts' does not resolve from ${rootDir}`,
      ),
    );
    expect(() => resolveRecord("nope-package")).toThrow(
      new Error(`routeTools.register[0].handler: 'nope-package' does not resolve from ${rootDir}`),
    );
    expect(() => resolveRecord("test/nitro/fixtures/app/lib/api.ts")).toThrow(
      new Error(
        `routeTools.register[0].handler: 'test/nitro/fixtures/app/lib/api.ts' does not resolve from ${rootDir}: write a path as ./test/nitro/fixtures/app/lib/api.ts`,
      ),
    );
    expect(() => resolveRecord("test/nitro/fixtures/app/lib/api")).toThrow(
      new Error(
        `routeTools.register[0].handler: 'test/nitro/fixtures/app/lib/api' does not resolve from ${rootDir}: write a path as ./test/nitro/fixtures/app/lib/api`,
      ),
    );
    expect(() => resolveRecord("test/nitro/../nitro/fixtures/app/lib/api.ts")).toThrow(
      new Error(
        `routeTools.register[0].handler: 'test/nitro/../nitro/fixtures/app/lib/api.ts' does not resolve from ${rootDir}: write a path as ./test/nitro/../nitro/fixtures/app/lib/api.ts`,
      ),
    );
  });
});

describe("toRecordRoute", () => {
  it("serves every path under the prefix of a record", () => {
    expect(toRecordRoute({ route: "/api" })).toBe("/api/**");
  });

  it("serves every path of a record registered at the root", () => {
    expect(toRecordRoute({ route: "/" })).toBe("/**");
  });
});

describe("renderRecordHandler", () => {
  it("mounts the record under its route on nitro's base URL, refusing a module whose default export is not a record", () => {
    const source = renderRecordHandler(apiRecord, { base: "/base/" });

    expect(source).toContain(`import * as record from "/app/lib/api.ts";`);
    expect(source).toContain(
      `throw new TypeError("routeTools.register '/api': the default export of './lib/api.ts' is not a defineEndpoints record: serve a plain handler as a route file");`,
    );
    expect(source).toContain(
      `export const app = new H3().register(defineEndpoints({ "/api": endpoints }));`,
    );
    expect(source).toContain(`export default new H3().mount("/base/", app);`);
  });
});

describe("setupRegister", () => {
  it("serves each record on every path under its route from its virtual module", () => {
    const nitro = { options: { baseURL: "/base/", virtual: {}, handlers: [] } } as unknown as Nitro;

    setupRegister(nitro, [apiRecord]);
    const renderModule = nitro.options.virtual["#route-tools/register/0"] as () => string;

    expect(nitro.options.handlers).toEqual([
      { route: "/api/**", handler: "#route-tools/register/0", lazy: true },
    ]);
    expect(Object.keys(nitro.options.virtual)).toEqual(["#route-tools/register/0"]);
    expect(renderModule()).toBe(renderRecordHandler(apiRecord, { base: "/base/" }));
  });
});

/** Resolves a record registered at `/api` from the repository root, `#fixtures` aliasing the fixture's `lib`. */
function resolveRecord(handler: string) {
  const [record] = resolveRecords([{ route: "/api", handler }], {
    rootDir,
    alias: { "#fixtures": fixtureLibDir },
  });

  return record;
}
