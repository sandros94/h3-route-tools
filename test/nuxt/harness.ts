/*
 * Shared steps of the `test/nuxt/*.e2e.test.ts` files: the fixture app `test/nuxt/fixtures/app/`,
 * its builds through `@nuxt/kit`, each in a build dir of its own under the fixture's `.nuxt/test/`,
 * and readers of what a build or a page outputs. Register `removeBuildDirs` in an `afterAll` of
 * every suite creating build dirs.
 */
import { randomUUID } from "node:crypto";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildNuxt, loadNuxt } from "@nuxt/kit";
import type { NuxtConfig, NuxtOptions } from "@nuxt/schema";
import { useTestContext } from "@nuxt/test-utils/e2e";

import type { ModuleOptions } from "../../src/nuxt/options.ts";

const buildDirs: string[] = [];

/** A Nuxt config merged over the fixture config. */
export type FixtureConfig = NuxtConfig & { routeTools?: ModuleOptions };

/** The fixture app the Nuxt module e2e tests run against. */
export const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/app", import.meta.url));

/** Builds the fixture app with `overrides`, returning its build dir. */
export async function buildFixture(overrides: FixtureConfig = {}): Promise<string> {
  const buildDir = createBuildDir();
  const nuxt = await loadNuxt({
    cwd: FIXTURE_DIR,
    overrides: { buildDir, nitro: { output: { dir: join(buildDir, "output") } }, ...overrides },
  });

  try {
    await buildNuxt(nuxt);
  } finally {
    await nuxt.close();
  }

  return buildDir;
}

/** A new build dir for the fixture app, which `removeBuildDirs` removes. */
export function createBuildDir(): string {
  const buildDir = join(FIXTURE_DIR, ".nuxt/test", randomUUID());
  buildDirs.push(buildDir);
  return buildDir;
}

/** Removes the build dirs `createBuildDir` created. */
export async function removeBuildDirs(): Promise<void> {
  await Promise.all(buildDirs.map((dir) => rm(dir, { recursive: true, force: true })));
}

/** The options of the Nuxt app `setup` from `@nuxt/test-utils/e2e` runs, inside its suite. */
export function useNuxtOptions(): NuxtOptions {
  return useTestContext().nuxt!.options;
}

/** The text of each `<p>` with an `id` in a page, by its `id`. */
export function toParagraphs(html: string): Record<string, string | undefined> {
  return Object.fromEntries(
    [...html.matchAll(/<p id="([\w-]+)">([^<]*)<\/p>/g)].map(([, id, text]) => [id, text]),
  );
}

/** The paths of the JavaScript files under `dir` whose source matches `pattern`. */
export async function readMatchingScripts(dir: string, pattern: RegExp): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });

  const matching: string[] = [];
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);

    if (
      entry.isFile() &&
      /\.m?js$/.test(entry.name) &&
      pattern.test(await readFile(path, "utf8"))
    ) {
      matching.push(path);
    }
  }

  return matching;
}
