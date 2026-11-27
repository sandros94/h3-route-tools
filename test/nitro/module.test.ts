import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import routeTools, { resolvable } from "../../src/nitro/index.ts";

const nitro = (rootDir: string) =>
  ({
    options: {
      rootDir,
      buildDir: join(rootDir, ".nitro"),
      preset: "node",
      baseURL: "/",
      virtual: {},
      handlers: [],
      routeTools: { types: { fetchdts: true } },
    },
    hooks: { hook: () => {} },
  }) as unknown as Nitro;

describe("h3-route-tools/nitro", () => {
  it("resolves fetchdts from h3-route-tools, whose declarations import it", () => {
    expect(resolvable("fetchdts")).toBe(true);
    expect(resolvable("h3-route-tools-missing-package")).toBe(false);
  });

  it("takes types.fetchdts in an app that does not depend on fetchdts itself", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "route-tools-module-"));
    expect(() => routeTools.setup!(nitro(rootDir))).not.toThrow();
  });
});
