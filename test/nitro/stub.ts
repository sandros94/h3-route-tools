/*
 * A nitro stub of the fixture app `test/nitro/fixtures/app/` for the unit tests of the nitro module:
 * enough options for its setup, and the hooks it adds recorded by name.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Nitro } from "nitro/types";

import type { RouteToolsOptions } from "../../src/nitro/options.ts";

const fixtureDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));

/**
 * Creates a nitro stub of the fixture app with a temp build dir, recording the hooks a module adds
 * by name.
 */
export function createStubNitro({
  preset = "node",
  routeTools = {},
}: { preset?: string; routeTools?: RouteToolsOptions } = {}) {
  const hooks = new Map<string, () => Promise<void>>();

  const nitro = {
    options: {
      rootDir: fixtureDir,
      buildDir: join(mkdtempSync(join(tmpdir(), "route-tools-module-")), ".nitro"),
      preset,
      dev: false,
      baseURL: "/",
      scanDirs: [],
      experimental: {},
      prerender: {},
      virtual: {},
      handlers: [],
      routeTools,
    },
    routing: { routes: { routes: [] } },
    hooks: { hook: (name: string, hook: () => Promise<void>) => hooks.set(name, hook) },
    logger: { debug: () => {} },
  } as unknown as Nitro;

  return { nitro, hooks };
}
