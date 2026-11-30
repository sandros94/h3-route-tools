/*
 * Builds and serves the nitro fixture app `test/nitro/fixtures/app/` in-process through the public
 * `nitro/builder` API, for the `test/nitro/*.e2e.test.ts` files. Each app gets its own build and
 * output dirs under the gitignored `test/nitro/.tmp/`, its root dir stays the fixture. Call the
 * helpers in a `describe` body: they close and remove what they create after that suite.
 */
import { randomUUID } from "node:crypto";
import { cp, readFile, readdir, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import {
  build,
  copyPublicAssets,
  createDevServer,
  createNitro,
  prepare,
  prerender,
  startPreview,
} from "nitro/builder";
import type { Nitro, NitroConfig } from "nitro/types";
import { afterAll } from "vitest";

import type { RouteToolsOptions } from "../../src/nitro/options.ts";

/** The fixture app the nitro module e2e tests run against. */
export const fixtureDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));

const tmpDir = fileURLToPath(new URL("./.tmp", import.meta.url));
const GENERATOR_MARKERS =
  /generateOpenAPIDocument|path-template-conflict|is registered for every method/;

/** A nitro config merged over the fixture config, as nitro merges config overrides. */
export type FixtureConfig = NitroConfig & { routeTools?: RouteToolsOptions };

/** A fixture app built or served by {@link buildFixture} or {@link serveFixture}. */
export interface FixtureApp {
  readonly nitro: Nitro;
  readonly rootDir: string;
  /** Requests a path of the app, in-process. */
  fetch(path: string, init?: RequestInit): Promise<Response>;
}

/**
 * Creates a nitro instance of the fixture with its own build and output dirs.
 *
 * @example
 * const nitro = await createFixture({ baseURL: "/base/" });
 */
export async function createFixture(
  config: FixtureConfig = {},
  { rootDir = fixtureDir }: { rootDir?: string } = {},
): Promise<Nitro> {
  const dir = join(tmpDir, randomUUID());
  afterAll(() => rm(dir, { recursive: true, force: true }));
  const nitro = await createNitro({
    logLevel: 1,
    ...config,
    rootDir,
    buildDir: join(dir, ".nitro"),
    output: { dir: join(dir, ".output") },
  });
  afterAll(() => nitro.close());
  return nitro;
}

/**
 * Builds the fixture for production as `nitro build` does (prepare, public assets, prerender,
 * build) and serves the output in-process.
 *
 * @example
 * const app = await buildFixture({ routeTools: { openapi: { mode: "jit" } } });
 * const res = await app.fetch("/_openapi.json");
 */
export async function buildFixture(config: FixtureConfig = {}): Promise<FixtureApp> {
  const nitro = await createFixture(config);
  await buildApp(nitro);
  const preview = await startPreview({ rootDir: fixtureDir, outputDir: nitro.options.output.dir });
  afterAll(() => preview.close());
  return {
    nitro,
    rootDir: fixtureDir,
    fetch: async (path, init) =>
      preview.fetch(new Request(new URL(path, "http://localhost"), init)),
  };
}

/**
 * Runs the production build steps of `nitro build` on a nitro instance.
 *
 * @example
 * await expect(buildApp(await createFixture({ handlers }))).rejects.toThrow("has errors");
 */
export async function buildApp(nitro: Nitro): Promise<void> {
  await prepare(nitro);
  await copyPublicAssets(nitro);
  await prerender(nitro);
  await build(nitro);
}

/**
 * Serves a copy of the fixture with the nitro dev server, as `nitro dev` does. The copy sits in
 * `test/nitro/.tmp/`, inside the repository so that it resolves `h3-route-tools`, and is removed
 * after the suite. `reloaded` resolves on the next `dev:reload`, rejecting on a `dev:error`.
 *
 * @example
 * const app = await serveFixture();
 * const reload = app.reloaded();
 * await writeFile(join(app.rootDir, "server/routes/added.get.ts"), source);
 * await reload;
 */
export async function serveFixture(
  config: FixtureConfig = {},
): Promise<FixtureApp & { reloaded(): Promise<void> }> {
  const rootDir = join(tmpDir, randomUUID());
  afterAll(() => rm(rootDir, { recursive: true, force: true }));
  await cp(fixtureDir, rootDir, {
    recursive: true,
    filter: (source) => !relative(fixtureDir, source).split(/[\\/]/).includes("node_modules"),
  });
  const nitro = await createFixture({ ...config, dev: true }, { rootDir });
  let pending: { resolve: () => void; reject: (cause: unknown) => void } | undefined;
  nitro.hooks.hook("dev:reload", () => pending?.resolve());
  nitro.hooks.hook("dev:error", (cause) => pending?.reject(cause));
  const reloaded = () =>
    new Promise<void>((resolve, reject) => {
      pending = { resolve, reject };
    });
  const server = createDevServer(nitro);
  afterAll(() => server.close());
  await prepare(nitro);
  const ready = reloaded();
  await build(nitro);
  await ready;
  return {
    nitro,
    rootDir,
    reloaded,
    fetch: async (path, init) => server.fetch(new Request(new URL(path, "http://localhost"), init)),
  };
}

/**
 * The script files under `dir` that hold the OpenAPI generator, relative to `dir`.
 *
 * @example
 * expect(await generatorFiles(join(nitro.options.output.dir, "server"))).toEqual([]);
 */
export async function generatorFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    if (
      entry.isFile() &&
      /\.m?js$/.test(entry.name) &&
      GENERATOR_MARKERS.test(await readFile(path, "utf8"))
    ) {
      found.push(relative(dir, path));
    }
  }
  return found;
}
