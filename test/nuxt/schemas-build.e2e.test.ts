import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildNuxt, loadNuxt } from "@nuxt/kit";
import type { NuxtConfig } from "@nuxt/schema";
import { afterAll, describe, expect, it } from "vitest";

import type { ModuleOptions } from "../../src/nuxt/options.ts";

const rootDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const protectedSchemas = fileURLToPath(new URL("../fixtures/protected-schemas/", import.meta.url));
const buildDirs: string[] = [];

/** Builds the fixture app with `overrides`, returning its build dir. */
async function build(overrides: NuxtConfig & { routeTools?: ModuleOptions }): Promise<string> {
  const buildDir = join(rootDir, ".nuxt/test", randomUUID());
  buildDirs.push(buildDir);
  const nuxt = await loadNuxt({
    cwd: rootDir,
    overrides: { buildDir, nitro: { output: { dir: join(buildDir, "output") } }, ...overrides },
  });
  try {
    await buildNuxt(nuxt);
  } finally {
    await nuxt.close();
  }
  return buildDir;
}

async function filesMatching(dir: string, pattern: RegExp): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    if (
      entry.isFile() &&
      /\.m?js$/.test(entry.name) &&
      pattern.test(await readFile(path, "utf8"))
    ) {
      found.push(path);
    }
  }
  return found;
}

describe("client schemas in the build", () => {
  afterAll(() => Promise.all(buildDirs.map((dir) => rm(dir, { recursive: true, force: true }))));

  it("fails the build for a schema importing a server handler, through Nuxt's import protection", async () => {
    await expect(
      build({
        // Nuxt protects imports outside its tests only
        test: false,
        routeTools: {
          register: [{ route: "/api/protected", handler: join(protectedSchemas, "record.ts") }],
        },
        hooks: {
          "pages:extend"(routes) {
            routes.push({ path: "/protected", file: join(protectedSchemas, "page.vue") });
          },
        },
      }),
    ).rejects.toThrow("Importing from server is not allowed in the Vue part of your app");
  });

  it("generates nothing and rewrites no call with `experimental.clientSchemas: false`", async () => {
    const buildDir = await build({ routeTools: { experimental: { clientSchemas: false } } });
    expect(existsSync(join(buildDir, "route-tools/schemas"))).toBe(false);
    expect(existsSync(join(buildDir, "route-tools/schemas.d.ts"))).toBe(false);
    // The fixture's schemas page keeps its call, left without the auto-import
    expect(
      await filesMatching(join(buildDir, "output/public"), /useEndpointSchemas\(/),
    ).not.toEqual([]);
  });
});
