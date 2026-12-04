import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import routeTools, { routeToolsServer } from "../../src/nitro/index.ts";

describe("h3-route-tools/nitro", () => {
  it("writes the route types before each build and after each scan", async () => {
    const { nitro, hookNames } = createStubNitro();

    await routeTools.setup!(nitro);

    expect(hookNames).toEqual(["build:before", "compiled"]);
  });

  it("serves without writing the route types through routeToolsServer", async () => {
    const { nitro, hookNames } = createStubNitro();

    await routeToolsServer.setup!(nitro);

    expect(hookNames).toEqual([]);
  });
});

/** Creates a nitro stub on a temp root dir, recording the names of the hooks a module adds. */
function createStubNitro() {
  const rootDir = mkdtempSync(join(tmpdir(), "route-tools-module-"));
  const hookNames: string[] = [];

  const nitro = {
    options: {
      rootDir,
      buildDir: join(rootDir, ".nitro"),
      preset: "node",
      baseURL: "/",
      virtual: {},
      handlers: [],
      routeTools: {},
    },
    hooks: { hook: (name: string) => hookNames.push(name) },
  } as unknown as Nitro;

  return { nitro, hookNames };
}
