/*
 * Creates, builds and serves the nitro fixture app `test/nitro/fixtures/app/` in-process through the
 * public `nitro/builder` API, for the nitro module tests in `test/nitro/` and the typed e2e tests in
 * `test/nitro/fixtures/app/`. Each app gets its own build and output dirs under the gitignored
 * `test/nitro/.tmp/`, its root dir stays the fixture. Call the helpers in a `describe` body: they
 * close and remove what they create after that suite. A config nitro refuses rejects before anything
 * is created, so a test may await that rejection.
 */
import { randomUUID } from "node:crypto";
import { cp, readFile, readdir, rm } from "node:fs/promises";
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
import { join, relative } from "pathe";
import { afterAll } from "vitest";

import type { RouteToolsOptions } from "../../src/nitro/options.ts";

/** The fixture app the nitro module tests run against. */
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
  /** Requests a path or a URL of the app, or a request to it, in-process. */
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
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
  const workDir = join(tmpDir, randomUUID());

  const nitro = await createNitro({
    logLevel: 1,
    ...config,
    rootDir,
    buildDir: join(workDir, ".nitro"),
    output: { dir: join(workDir, ".output") },
  });
  afterAll(async () => {
    await nitro.close();
    await rm(workDir, { recursive: true, force: true });
  });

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
    fetch: async (input, init) => preview.fetch(toRequest(input, init)),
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
  let pendingReload: { resolve: () => void; reject: (cause: unknown) => void } | undefined;
  nitro.hooks.hook("dev:reload", () => pendingReload?.resolve());
  nitro.hooks.hook("dev:error", (cause) => pendingReload?.reject(cause));
  const reloaded = () =>
    new Promise<void>((resolve, reject) => {
      pendingReload = { resolve, reject };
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
    fetch: async (input, init) => server.fetch(toRequest(input, init)),
  };
}

/**
 * Reads the OpenAPI document a build of the fixture prerendered into its public dir.
 *
 * @example
 * const document = await readPrerenderedDocument(app.nitro);
 * expect(Object.keys(document.paths)).toContain("/notes");
 */
export async function readPrerenderedDocument(nitro: Nitro): Promise<any> {
  const { publicDir } = nitro.options.output;
  return JSON.parse(await readFile(join(publicDir, "_openapi.json"), "utf8"));
}

/**
 * Reads the status, the body and the `x-middleware` header a response of the fixture carries,
 * the header listing the middleware of the record that served it.
 *
 * @example
 * expect(await readTracedResponse(app.fetch("/api/projects"))).toEqual([200, "[]", "api"]);
 */
export async function readTracedResponse(
  response: Promise<Response>,
): Promise<[status: number, body: string, middleware: string | null]> {
  const served = await response;
  return [served.status, await served.text(), served.headers.get("x-middleware")];
}

/**
 * Finds the script files under `dir` that hold the OpenAPI generator, relative to `dir`.
 *
 * @example
 * expect(await findGeneratorFiles(join(nitro.options.output.dir, "server"))).toEqual([]);
 */
export async function findGeneratorFiles(dir: string): Promise<string[]> {
  const generatorFiles: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.m?js$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);

    if (GENERATOR_MARKERS.test(await readFile(path, "utf8"))) {
      generatorFiles.push(relative(dir, path));
    }
  }

  return generatorFiles;
}

/** A request of `input`, a path resolved against `http://localhost`. */
function toRequest(input: Request | URL | string, init?: RequestInit): Request {
  return input instanceof Request
    ? new Request(input, init)
    : new Request(new URL(input, "http://localhost"), init);
}
