/*
 * Smoke-tests the route-tools nitro module in the nitro app of the current directory, through the
 * nitro CLI. Run it from a playground: `node ../route-tools-nitro/scripts/smoke.ts [options]`.
 *
 *   --expect <path>     an OpenAPI path every served document must hold (repeatable)
 *   --dev <modes>       dev servers to check, comma-separated: rolldown, unbundled, vite
 *   --runtime <name>    where built servers run: node (default) or workerd
 *   --probe <path>      a route every built server must answer with a 2xx (repeatable)
 *   --skip <checks>     checks to skip, comma-separated
 *
 * The app's nitro config reads ROUTE_TOOLS_OPENAPI_MODE, ROUTE_TOOLS_FAIL_ON and
 * ROUTE_TOOLS_BROKEN (registering `conflictingHandlers` of `route-tools-nitro/fixtures`).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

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
const docRoute = "/_openapi.json";
const typesFile = join(root, "node_modules/.nitro/types/route-tools.d.ts");
const smokeDir = join(root, "server/routes/_smoke");
const smokeRoute = {
  file: join(smokeDir, "[id].get.ts"),
  doc: "/_smoke/{id}",
  key: '"/_smoke/:id"',
};
const mismatchFile = join(smokeDir, "[slug]/mismatch.get.ts");
const generatorMarkers =
  /generateOpenAPIDocument|path-template-conflict|is registered for every method/;
const skipped = new Set(values.skip.split(",").filter(Boolean));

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

interface Result {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

const results: Result[] = [];

async function check(name: string, run: () => Promise<string>): Promise<void> {
  if (skipped.has(name.split(/[ -]/)[0]!)) return;
  const start = Date.now();
  try {
    const detail = await run();
    results.push({ name, ok: true, detail: `${detail} (${Date.now() - start}ms)` });
    console.log(`ok    ${name}: ${detail}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    results.push({ name, ok: false, detail });
    console.log(`FAIL  ${name}: ${detail.split("\n").join("\n      ")}`);
  }
}

interface Run {
  readonly code: number | null;
  readonly output: string;
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<Run> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env } });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => done({ code, output }));
  });
}

interface Server {
  readonly url: string;
  readonly output: () => string;
  stop(): Promise<void>;
}

function start(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Omit<Server, "url"> & { port: Promise<number> } {
  const portPromise = freePort();
  let output = "";
  let child: ReturnType<typeof spawn> | undefined;
  const ready = portPromise.then((port) => {
    child = spawn(command, [...args, "--port", String(port)], {
      cwd: root,
      env: { ...process.env, PORT: String(port), ...env },
      detached: true,
    });
    child.stdout!.on("data", (chunk) => (output += chunk));
    child.stderr!.on("data", (chunk) => (output += chunk));
    return port;
  });
  return {
    port: ready,
    output: () => output,
    async stop() {
      await ready;
      if (!child || child.exitCode !== null) return;
      const closed = new Promise((done) => child!.on("close", done));
      try {
        process.kill(-child.pid!, "SIGTERM");
      } catch {}
      await Promise.race([closed, sleep(3000)]);
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
    },
  };
}

async function serve(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<Server> {
  const server = start(command, args, env);
  const port = await server.port;
  const url = `http://localhost:${port}`;
  await until(async () => (await fetch(url).catch(() => undefined)) !== undefined, {
    timeout: 30_000,
    what: () => `${command} ${args.join(" ")} to listen:\n${server.output()}`,
  });
  return { url, output: server.output, stop: server.stop };
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.listen(0, () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? done(address.port) : fail()));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function until(
  condition: () => Promise<boolean> | boolean,
  { timeout, what }: { timeout: number; what: () => string },
): Promise<number> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (await condition()) return Date.now() - startedAt;
    await sleep(50);
  }
  throw new Error(`timed out after ${timeout}ms waiting for ${what()}`);
}

async function document(url: string): Promise<{ paths: Record<string, unknown> } | undefined> {
  const res = await fetch(`${url}${docRoute}`).catch(() => undefined);
  if (!res?.ok) return undefined;
  return (await res.json()) as { paths: Record<string, unknown> };
}

function expectPaths(doc: { paths: Record<string, unknown> } | undefined): string {
  if (!doc) throw new Error(`${docRoute} is not served`);
  const missing = values.expect.filter((path) => !Object.hasOwn(doc.paths, path));
  if (missing.length > 0) {
    throw new Error(
      `${docRoute} lacks ${missing.join(", ")}, has ${Object.keys(doc.paths).join(", ")}`,
    );
  }
  return `${Object.keys(doc.paths).length} paths`;
}

async function types(): Promise<string> {
  return readFile(typesFile, "utf8").catch(() => "");
}

async function grepServer(): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.m?js$/.test(entry.name) && generatorMarkers.test(await readFile(path, "utf8"))) {
        found.push(path.slice(root.length + 1));
      }
    }
  };
  await walk(join(root, ".output/server"));
  return found;
}

async function startBuilt(): Promise<Server> {
  const server =
    values.runtime === "workerd"
      ? await startWorkerd()
      : await serve(process.execPath, [join(root, ".output/server/index.mjs")]);
  for (const path of values.probe) {
    const res = await fetch(`${server.url}${path}`);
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
        what: () => `${docRoute}:\n${server.output()}`,
      });
      expectPaths(await document(server.url));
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
    const prepared = await run(bin("route-tools-nitro"), ["prepare"]);
    if (prepared.code !== 0 || !existsSync(typesFile)) throw new Error(prepared.output);
    const tsc = await run(bin("tsc"), ["--noEmit"]);
    if (tsc.code !== 0) throw new Error(tsc.output);
    return "route-tools.d.ts written, tsc --noEmit passes";
  });

  await check("params check fails tsc on a mismatched params schema", async () => {
    try {
      await mkdir(dirname(mismatchFile), { recursive: true });
      await writeFile(mismatchFile, MISMATCH_ENDPOINT);
      await run(bin("route-tools-nitro"), ["prepare"]);
      const tsc = await run(bin("tsc"), ["--noEmit"]);
      const message =
        /param 'slug' of '\/_smoke\/:slug\/mismatch' is missing from the params schema/;
      if (tsc.code === 0 || !message.test(tsc.output))
        throw new Error(`tsc did not report it:\n${tsc.output}`);
      return "tsc reports the missing param";
    } finally {
      await rm(smokeDir, { recursive: true, force: true });
      await run(bin("route-tools-nitro"), ["prepare"]);
    }
  });

  for (const mode of values.dev.split(",").filter(Boolean)) await devCheck(mode);

  await check("serve (no build) generates the document on request", async () => {
    const server = await serve(bin("nitro"), ["serve"]);
    try {
      return expectPaths(await document(server.url));
    } finally {
      await server.stop();
    }
  });

  await check("build writes a static document without the generator", async () => {
    const build = await run(bin("nitro"), ["build"]);
    if (build.code !== 0) throw new Error(build.output);
    if (!existsSync(join(root, ".output/public", docRoute))) throw new Error("no static document");
    const found = await grepServer();
    if (found.length > 0) throw new Error(`generator in ${found.join(", ")}`);
    const server = await startBuilt();
    try {
      return `${expectPaths(await document(server.url))}, generator absent from .output/server`;
    } finally {
      await server.stop();
    }
  });

  await check("build with mode jit ships the generator", async () => {
    const build = await run(bin("nitro"), ["build"], { ROUTE_TOOLS_OPENAPI_MODE: "jit" });
    if (build.code !== 0) throw new Error(build.output);
    if (existsSync(join(root, ".output/public", docRoute)))
      throw new Error("a static document was written");
    const found = await grepServer();
    if (found.length === 0) throw new Error("no generator in .output/server");
    const server = await startBuilt();
    try {
      return `${expectPaths(await document(server.url))}, generator in ${found.join(", ")}`;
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

const failed = results.filter(({ ok }) => !ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exitCode = failed > 0 ? 1 : 0;
