/*
 * Smoke-tests the route-tools nitro module in the nitro app of the current directory, through the
 * nitro CLI. Run it from a playground: `node ../../test/smoke/nitro.ts [options]`.
 *
 *   --expect <path>     an OpenAPI path every served document must hold (repeatable)
 *   --dev <modes>       dev servers to check, comma-separated: rolldown, unbundled, vite
 *   --runtime <name>    where built servers run: node (default) or workerd
 *   --probe <path>      a route every built server must answer with a 2xx (repeatable)
 *   --skip <checks>     checks to skip, comma-separated
 *
 * The app's nitro config reads ROUTE_TOOLS_OPENAPI_MODE, ROUTE_TOOLS_FAIL_ON and
 * ROUTE_TOOLS_BROKEN (registering `conflictingHandlers` of `test/smoke/fixtures`). Types are
 * prepared with the `h3-route-tools nitro prepare` bin.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

import {
  DOC_ROUTE,
  createChecks,
  document,
  expectPaths,
  grepGenerator,
  run as runIn,
  serve as serveIn,
  until,
} from "./harness.ts";
import type { Server } from "./harness.ts";

const { values } = parseArgs({
  options: {
    expect: { type: "string", multiple: true, default: [] },
    dev: { type: "string", default: "rolldown" },
    runtime: { type: "string", default: "node" },
    probe: { type: "string", multiple: true, default: [] },
    skip: { type: "string", default: "" },
  },
});

const root = process.cwd();
const bin = (name: string) => join(root, "node_modules/.bin", name);
const typesFile = join(root, "node_modules/.nitro/types/route-tools.d.ts");
const smokeDir = join(root, "server/routes/_smoke");
const smokeRoute = {
  file: join(smokeDir, "[id].get.ts"),
  doc: "/_smoke/{id}",
  key: '"/_smoke/:id"',
};
const mismatchFile = join(smokeDir, "[slug]/mismatch.get.ts");
const { check, finish } = createChecks({ skip: values.skip });
const run = (command: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  runIn(command, args, { cwd: root, env });
const serve = (command: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  serveIn(command, args, { cwd: root, env });

const SMOKE_ENDPOINT = `import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({ method: "GET", handler: () => ({ smoke: true }) });
`;

const MISMATCH_ENDPOINT = `import { defineEndpoint } from "h3-route-tools";

const params = {
  "~standard": {
    version: 1 as const,
    vendor: "smoke",
    validate: (value: unknown) => ({ value: value as { id: string } }),
    types: undefined as { readonly input: { id: string }; readonly output: { id: string } } | undefined,
  },
};

export default defineEndpoint({ method: "GET", validate: { params }, handler: () => "mismatch" });
`;

async function types(): Promise<string> {
  return readFile(typesFile, "utf8").catch(() => "");
}

async function startBuilt({ base = "" }: { base?: string } = {}): Promise<Server> {
  const server =
    values.runtime === "workerd"
      ? await startWorkerd()
      : await serve(process.execPath, [join(root, ".output/server/index.mjs")]);
  for (const path of values.probe) {
    const res = await fetch(`${server.url}${base}${path}`);
    if (!res.ok) {
      await server.stop();
      throw new Error(`${path} answered ${res.status} on ${values.runtime}`);
    }
  }
  return server;
}

async function startWorkerd(): Promise<Server> {
  const { Miniflare } = await import("miniflare");
  const mf = new Miniflare({
    modules: true,
    modulesRules: [{ type: "ESModule", include: ["**/*.mjs"] }],
    modulesRoot: join(root, ".output/server"),
    scriptPath: join(root, ".output/server/index.mjs"),
    compatibilityDate: "2026-07-30",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      directory: join(root, ".output/public"),
      binding: "ASSETS",
      routerConfig: { has_user_worker: true },
    },
  });
  const url = (await mf.ready).href.replace(/\/$/, "");
  return { url, output: () => "", stop: () => mf.dispose() };
}

async function devCheck(mode: string): Promise<void> {
  await check(`dev-${mode} doc and types follow route files`, async () => {
    await rm(typesFile, { force: true });
    const [command, args] =
      mode === "vite"
        ? [bin("vite"), ["dev", "--config", "vite.smoke.config.ts", "--strictPort"]]
        : [bin("nitro"), mode === "unbundled" ? ["serve", "--dev"] : ["dev"]];
    const server = await serve(command, args);
    try {
      await until(async () => (await document(server.url)) !== undefined, {
        timeout: 20_000,
        what: () => `${DOC_ROUTE}:\n${server.output()}`,
      });
      expectPaths(await document(server.url), { expect: values.expect });
      const initialTypes = (await types()) !== "";
      const hasRoute = async () =>
        Object.hasOwn((await document(server.url))?.paths ?? {}, smokeRoute.doc);
      const typed = async () => (await types()).includes(smokeRoute.key);
      const follow = async (present: boolean) => {
        const [doc, typesAt] = await Promise.all([
          until(async () => (await hasRoute()) === present, {
            timeout: 10_000,
            what: () => `${smokeRoute.doc} to ${present ? "enter" : "leave"} the document`,
          }),
          until(async () => (await typed()) === present, { timeout: 5_000, what: () => "" }).catch(
            () => undefined,
          ),
        ]);
        return { doc, types: typesAt };
      };
      await mkdir(dirname(smokeRoute.file), { recursive: true });
      await writeFile(smokeRoute.file, SMOKE_ENDPOINT);
      const added = await follow(true);
      await rm(smokeDir, { recursive: true, force: true });
      const removed = await follow(false);
      const typesFollow =
        added.types === undefined
          ? "types stale (not rewritten after the rescan)"
          : `types +${added.types}ms -${removed.types === undefined ? "stale" : `${removed.types}ms`}`;
      return `initial types ${initialTypes ? "written" : "missing"}, doc +${added.doc}ms -${removed.doc}ms, ${typesFollow}`;
    } finally {
      await rm(smokeDir, { recursive: true, force: true });
      await server.stop();
    }
  });
}

try {
  await check("types prepared and typechecked", async () => {
    const prepared = await run(bin("h3-route-tools"), ["nitro", "prepare"]);
    if (prepared.code !== 0 || !existsSync(typesFile)) throw new Error(prepared.output);
    const tsc = await run(bin("tsc"), ["--noEmit"]);
    if (tsc.code !== 0) throw new Error(tsc.output);
    return "route-tools.d.ts written, tsc --noEmit passes";
  });

  await check("params check fails tsc on a mismatched params schema", async () => {
    try {
      await mkdir(dirname(mismatchFile), { recursive: true });
      await writeFile(mismatchFile, MISMATCH_ENDPOINT);
      await run(bin("h3-route-tools"), ["nitro", "prepare"]);
      const tsc = await run(bin("tsc"), ["--noEmit"]);
      const message =
        /param 'slug' of '\/_smoke\/:slug\/mismatch' is missing from the params schema/;
      if (tsc.code === 0 || !message.test(tsc.output))
        throw new Error(`tsc did not report it:\n${tsc.output}`);
      return "tsc reports the missing param";
    } finally {
      await rm(smokeDir, { recursive: true, force: true });
      await run(bin("h3-route-tools"), ["nitro", "prepare"]);
    }
  });

  for (const mode of values.dev.split(",").filter(Boolean)) await devCheck(mode);

  await check("serve (no build) generates the document on request", async () => {
    const server = await serve(bin("nitro"), ["serve"]);
    try {
      return expectPaths(await document(server.url), { expect: values.expect });
    } finally {
      await server.stop();
    }
  });

  await check("build writes a static document without the generator", async () => {
    const build = await run(bin("nitro"), ["build"]);
    if (build.code !== 0) throw new Error(build.output);
    if (!existsSync(join(root, ".output/public", DOC_ROUTE))) throw new Error("no static document");
    const found = await grepGenerator(join(root, ".output/server"), { root });
    if (found.length > 0) throw new Error(`generator in ${found.join(", ")}`);
    const server = await startBuilt();
    try {
      return `${expectPaths(await document(server.url), { expect: values.expect })}, generator absent from .output/server`;
    } finally {
      await server.stop();
    }
  });

  await check("build with mode jit ships the generator", async () => {
    const build = await run(bin("nitro"), ["build"], { ROUTE_TOOLS_OPENAPI_MODE: "jit" });
    if (build.code !== 0) throw new Error(build.output);
    if (existsSync(join(root, ".output/public", DOC_ROUTE)))
      throw new Error("a static document was written");
    const found = await grepGenerator(join(root, ".output/server"), { root });
    if (found.length === 0) throw new Error("no generator in .output/server");
    const server = await startBuilt();
    try {
      return `${expectPaths(await document(server.url), { expect: values.expect })}, generator in ${found.join(", ")}`;
    } finally {
      await server.stop();
    }
  });

  await check("base URL build serves the routes and the document under it", async () => {
    const build = await run(bin("nitro"), ["build"], { NITRO_APP_BASE_URL: "/base/" });
    if (build.code !== 0) throw new Error(build.output);
    const server = await startBuilt({ base: "/base" });
    try {
      const doc = await document(`${server.url}/base`);
      const servers = JSON.stringify(doc?.servers);
      if (servers === undefined) throw new Error("no servers entry for the base URL");
      return `${expectPaths(doc, { expect: values.expect })}, servers ${servers}, ${values.probe.length} probes under /base`;
    } finally {
      await server.stop();
    }
  });

  await check("failOn error fails a build on an error diagnostic", async () => {
    const build = await run(bin("nitro"), ["build"], { ROUTE_TOOLS_BROKEN: "1" });
    if (build.code === 0) throw new Error(`the build passed:\n${build.output}`);
    if (!/error path-template-conflict/.test(build.output) || !/has errors/.test(build.output)) {
      throw new Error(build.output);
    }
    return "build exits 1 with path-template-conflict";
  });
} finally {
  await rm(smokeDir, { recursive: true, force: true });
}

finish();
