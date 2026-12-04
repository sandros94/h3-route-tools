import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { toRecordRoute, resolveRecords } from "../../src/nitro/register.ts";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const fixtureLibDir = join(rootDir, "test/nitro/fixtures/app/lib");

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

  it("keeps a package specifier that resolves from the root dir", () => {
    expect(resolveRecord("h3-route-tools")?.specifier).toBe("h3-route-tools");
  });

  it("refuses a handler that does not resolve", () => {
    expect(() => resolveRecord("./test/nitro/fixtures/nope.ts")).toThrow(
      `routeTools.register[0].handler: './test/nitro/fixtures/nope.ts' does not resolve from ${rootDir}`,
    );
    expect(() => resolveRecord("test/nitro/fixtures/app/lib/api.ts")).toThrow(
      `routeTools.register[0].handler: 'test/nitro/fixtures/app/lib/api.ts' does not resolve from ${rootDir}: write a path as ./test/nitro/fixtures/app/lib/api.ts`,
    );
  });
});

describe("toRecordRoute", () => {
  it("serves every path of a record registered at the root", () => {
    expect(toRecordRoute({ route: "/" })).toBe("/**");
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
