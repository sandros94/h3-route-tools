import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { registerRoute, resolveRecords } from "../../src/nitro/register.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const fixtures = join(root, "test/nitro/fixtures/app/server/lib");

describe("resolveRecords", () => {
  const resolveAt = (handler: string) =>
    resolveRecords([{ route: "/api", handler }], {
      rootDir: root,
      alias: { "#fixtures": fixtures },
    })[0];

  it("resolves paths against the root dir, extensions and aliases included", () => {
    const specifier = join(fixtures, "api.ts");
    expect(resolveAt("./test/nitro/fixtures/app/server/lib/api.ts")).toEqual({
      route: "/api",
      handler: "./test/nitro/fixtures/app/server/lib/api.ts",
      specifier,
      module: "#route-tools/register/0",
    });
    expect(resolveAt("./test/nitro/fixtures/app/server/lib/api")?.specifier).toBe(specifier);
    expect(resolveAt(specifier)?.specifier).toBe(specifier);
    expect(resolveAt("#fixtures/api.ts")?.specifier).toBe(specifier);
  });

  it("keeps a package specifier that resolves from the root dir", () => {
    expect(resolveAt("h3-route-tools")?.specifier).toBe("h3-route-tools");
  });

  it("refuses a handler that does not resolve", () => {
    expect(() => resolveAt("./test/nitro/fixtures/nope.ts")).toThrow(
      `routeTools.register[0].handler: './test/nitro/fixtures/nope.ts' does not resolve from ${root}`,
    );
    expect(() => resolveAt("test/nitro/fixtures/app/server/lib/api.ts")).toThrow(
      `routeTools.register[0].handler: 'test/nitro/fixtures/app/server/lib/api.ts' does not resolve from ${root}: write a path as ./test/nitro/fixtures/app/server/lib/api.ts`,
    );
  });
});

describe("registerRoute", () => {
  it("serves every path of a record registered at the root", () => {
    expect(registerRoute({ route: "/" })).toBe("/**");
  });
});
