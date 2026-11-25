/*
 * Runs the request suite of `suite.mjs` against the app of `app.mjs`, built from `dist/`, on
 * node, bun, deno and workerd (through miniflare), then prints one line per runtime.
 * Run it with `pnpm test:runtimes`, which builds first. Bun and Deno are looked up on PATH,
 * then in ~/.bun/bin and ~/.deno/bin.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Miniflare } from "miniflare";
import { build } from "rolldown";

import { cases, runSuite } from "./suite.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const serveEntry = join(here, "serve.mjs");

if (!existsSync(join(here, "../../dist/index.mjs"))) {
  console.error("dist/ is missing: run `pnpm build` first");
  process.exit(1);
}

const which = (name, fallback) => (existsSync(fallback) ? fallback : name);

const servers = {
  node: [process.execPath, [serveEntry]],
  bun: [which("bun", join(homedir(), ".bun/bin/bun")), [serveEntry]],
  deno: [which("deno", join(homedir(), ".deno/bin/deno")), ["run", "-A", serveEntry]],
};

function startServer([command, args], port) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, PORT: String(port) } });
    let output = "";
    const timer = setTimeout(() => fail(new Error(`no READY line within 20s:\n${output}`)), 20_000);
    const fail = (error) => {
      clearTimeout(timer);
      child.kill();
      reject(error);
    };
    child.on("error", fail);
    child.on("exit", (code) => fail(new Error(`exited with ${code}:\n${output}`)));
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        output += chunk;
        const ready = /READY (\S+)/.exec(output);
        if (!ready) return;
        clearTimeout(timer);
        child.removeAllListeners("exit");
        resolve({ url: ready[1], stop: () => child.kill() });
      });
    }
  });
}

async function startWorkerd() {
  const dir = await mkdtemp(join(tmpdir(), "h3-route-tools-workerd-"));
  const scriptPath = join(dir, "worker.mjs");
  await build({
    input: join(here, "worker.mjs"),
    platform: "browser",
    resolve: { conditionNames: ["workerd", "worker", "browser", "import", "default"] },
    output: { file: scriptPath, format: "esm" },
    logLevel: "silent",
  });
  const mf = new Miniflare({
    modules: true,
    modulesRoot: dir,
    scriptPath,
    compatibilityDate: "2026-07-30",
  });
  const url = await mf.ready;
  return {
    url: url.href,
    stop: async () => {
      await mf.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

const results = {};
let port = 41_730;
const starters = {
  ...Object.fromEntries(
    Object.entries(servers).map(([name, server]) => [name, () => startServer(server, port++)]),
  ),
  workerd: startWorkerd,
};
for (const [runtime, start] of Object.entries(starters)) {
  let server;
  try {
    server = await start();
    results[runtime] = await runSuite(server.url);
  } catch (error) {
    results[runtime] = { "server did not start": String(error?.message ?? error) };
  } finally {
    await server?.stop();
  }
}

const total = Object.keys(cases).length;
console.log(`\n${"runtime".padEnd(9)} result`);
for (const [runtime, failures] of Object.entries(results)) {
  const failed = Object.keys(failures).length;
  console.log(`${runtime.padEnd(9)} ${failed === 0 ? `pass ${total}/${total}` : `FAIL ${failed}`}`);
  for (const [name, message] of Object.entries(failures)) console.log(`  - ${name}: ${message}`);
}
process.exit(Object.values(results).some((failures) => Object.keys(failures).length > 0) ? 1 : 0);
