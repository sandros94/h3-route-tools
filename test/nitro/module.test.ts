import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import routeTools, { routeToolsServer } from "../../src/nitro/index.ts";

const nitro = () => {
  const rootDir = mkdtempSync(join(tmpdir(), "route-tools-module-"));
  const hooked: string[] = [];
  const instance = {
    options: {
      rootDir,
      buildDir: join(rootDir, ".nitro"),
      preset: "node",
      baseURL: "/",
      virtual: {},
      handlers: [],
      routeTools: {},
    },
    hooks: { hook: (name: string) => hooked.push(name) },
  } as unknown as Nitro;
  return { instance, hooked };
};

describe("h3-route-tools/nitro", () => {
  it("writes the route types before each build and after each scan", async () => {
    const { instance, hooked } = nitro();
    await routeTools.setup!(instance);
    expect(hooked).toEqual(["build:before", "compiled"]);
  });

  it("serves without writing the route types through routeToolsServer", async () => {
    const { instance, hooked } = nitro();
    await routeToolsServer.setup!(instance);
    expect(hooked).toEqual([]);
  });
});
