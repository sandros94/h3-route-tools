import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

import { join } from "pathe";
import { describe, expect, it } from "vitest";

import { resolveRecords } from "../../src/nitro/register.ts";
import { createFixture, fixtureDir } from "./harness.ts";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const fixtureLibDir = join(fixtureDir, "lib");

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

  it("refuses a handler that does not resolve, which nitro rejects at setup, hinting at a path a package specifier names", async () => {
    const from = `${fixtureDir}/`;

    await expect(createWithRecord("./lib/nope.ts")).rejects.toThrow(
      new Error(`routeTools.register[0].handler: './lib/nope.ts' does not resolve from ${from}`),
    );
    await expect(createWithRecord("nope-package")).rejects.toThrow(
      new Error(`routeTools.register[0].handler: 'nope-package' does not resolve from ${from}`),
    );
    await expect(createWithRecord("lib/api.ts")).rejects.toThrow(
      new Error(
        `routeTools.register[0].handler: 'lib/api.ts' does not resolve from ${from}: write a path as ./lib/api.ts`,
      ),
    );
    await expect(createWithRecord("lib/api")).rejects.toThrow(
      new Error(
        `routeTools.register[0].handler: 'lib/api' does not resolve from ${from}: write a path as ./lib/api`,
      ),
    );
    await expect(createWithRecord("server/../lib/api.ts")).rejects.toThrow(
      new Error(
        `routeTools.register[0].handler: 'server/../lib/api.ts' does not resolve from ${from}: write a path as ./server/../lib/api.ts`,
      ),
    );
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

/** Creates the fixture with a record of `handler` registered at `/v2`, before its own. */
function createWithRecord(handler: string) {
  return createFixture({ routeTools: { register: [{ route: "/v2", handler }] } });
}
