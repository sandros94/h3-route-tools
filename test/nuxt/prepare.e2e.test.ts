import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildNuxt, loadNuxt, writeTypes } from "@nuxt/kit";
import type { NuxtConfig } from "@nuxt/schema";
import { afterAll, describe, expect, it } from "vitest";

import { resolveModuleOptions } from "../../src/nuxt/options.ts";
import type { ModuleOptions } from "../../src/nuxt/options.ts";

const rootDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const buildDirs: string[] = [];

afterAll(() => Promise.all(buildDirs.map((dir) => rm(dir, { recursive: true, force: true }))));

/** Prepares the fixture as `nuxt prepare` does, with `overrides` on its config, in a build dir of its own. */
async function prepare(
  overrides: NuxtConfig & { routeTools?: ModuleOptions } = {},
): Promise<string> {
  const buildDir = join(rootDir, ".nuxt/test", randomUUID());
  buildDirs.push(buildDir);
  const nuxt = await loadNuxt({
    cwd: rootDir,
    overrides: { ...overrides, buildDir, typesDir: buildDir, _prepare: true },
  });
  try {
    await buildNuxt(nuxt);
    await writeTypes(nuxt);
  } finally {
    await nuxt.close();
  }
  return buildDir;
}

describe("a prepared app", () => {
  it("adds the params and record checks to the server typecheck", async () => {
    const buildDir = await prepare();
    const tsconfig = JSON.parse(await readFile(join(buildDir, "tsconfig.server.json"), "utf8"));
    expect(tsconfig.include).toContain("./route-tools/routes.check.ts");
    const checks = await readFile(join(buildDir, "route-tools/routes.check.ts"), "utf8");
    expect(checks).toContain('satisfies ParamsIssues<"/api/catalog/:sku", typeof import(');
    expect(checks).toContain(
      'satisfies RecordIssues<"/api/catalog", "#layers/catalog/server/reviews", typeof import(',
    );
  });

  it("auto-imports only the names autoImports lists, useEndpointFetch typed as Nuxt types useFetch without strictEndpointFetch", async () => {
    const buildDir = await prepare({
      routeTools: {
        autoImports: ["useEndpointFetch", "defineEndpoint"],
        experimental: { strictEndpointFetch: false },
      },
    });
    const { app, server } = resolveModuleOptions().autoImports;
    const declared = async (file: string, names: readonly string[]) => {
      const source = await readFile(join(buildDir, "types", file), "utf8");
      return names.filter((name) => source.includes(`  const ${name}: typeof import(`));
    };
    expect(await declared("imports.d.ts", app)).toEqual(["useEndpointFetch"]);
    expect(await declared("server-imports.d.ts", server)).toEqual(["defineEndpoint"]);
    expect(await readFile(join(buildDir, "types/imports.d.ts"), "utf8")).toMatch(
      /const useEndpointFetch: typeof import\('[^']*\/use-endpoint-fetch[.\w]*'\)\.useEndpointFetch/,
    );
  });
});
