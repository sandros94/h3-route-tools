import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { buildNuxt, loadNuxt, writeTypes } from "@nuxt/kit";
import { afterAll, describe, expect, it } from "vitest";

import { resolveModuleOptions } from "../../src/nuxt/options.ts";
import { FIXTURE_DIR, createBuildDir, removeBuildDirs } from "./harness.ts";
import type { FixtureConfig } from "./harness.ts";

describe("a prepared app", () => {
  afterAll(removeBuildDirs);

  it("adds the params and record checks to the server typecheck", async () => {
    const buildDir = await prepareFixture();
    const tsconfig = JSON.parse(await readFile(join(buildDir, "tsconfig.server.json"), "utf8"));
    const checks = await readFile(join(buildDir, "route-tools/routes.check.ts"), "utf8");

    expect(tsconfig.include).toContain("./route-tools/routes.check.ts");
    expect(checks).toMatch(/satisfies ParamsIssues<"\/api\/catalog\/:sku", Module\d+>;/);
    expect(checks).toMatch(
      /satisfies RecordIssues<"\/api\/catalog", "#layers\/catalog\/server\/reviews", Module\d+>;/,
    );
  });

  it("auto-imports only the names autoImports lists", async () => {
    const { app, server } = resolveModuleOptions().autoImports;

    const buildDir = await prepareFixture({
      routeTools: { autoImports: ["useEndpointFetch", "defineEndpoint"] },
    });

    expect(await readDeclaredImports(buildDir, "imports.d.ts", app)).toEqual(["useEndpointFetch"]);
    expect(await readDeclaredImports(buildDir, "server-imports.d.ts", server)).toEqual([
      "defineEndpoint",
    ]);
  });
});

/** Prepares the fixture as `nuxt prepare` does, with `overrides` on its config, in a build dir of its own. */
async function prepareFixture(overrides: FixtureConfig = {}): Promise<string> {
  const buildDir = createBuildDir();
  const nuxt = await loadNuxt({
    cwd: FIXTURE_DIR,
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

/** The names of `names` a generated declaration file of the build dir's `types/` declares. */
async function readDeclaredImports(buildDir: string, file: string, names: readonly string[]) {
  const source = await readFile(join(buildDir, "types", file), "utf8");

  return names.filter((name) => source.includes(`  const ${name}: typeof import(`));
}
