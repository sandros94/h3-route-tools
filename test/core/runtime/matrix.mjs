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
import { fileURLToPath } from "node:url";

import { Miniflare } from "miniflare";
import { join } from "pathe";
import { build } from "rolldown";

import { cases, runSuite } from "./suite.mjs";

const runtimeDir = fileURLToPath(new URL(".", import.meta.url));
const serveEntry = join(runtimeDir, "serve.mjs");

if (!existsSync(join(runtimeDir, "../../../dist/core/index.mjs"))) {
  console.error("dist/ is missing: run `pnpm build` first");
  process.exit(1);
}

const servers = {
  node: [process.execPath, [serveEntry]],
  bun: [resolveCommand("bun", join(homedir(), ".bun/bin/bun")), [serveEntry]],
  deno: [resolveCommand("deno", join(homedir(), ".deno/bin/deno")), ["run", "-A", serveEntry]],
};

let nextPort = 41_730;
const starters = {
  ...Object.fromEntries(
    Object.entries(servers).map(([name, server]) => [name, () => startServer(server, nextPort++)]),
  ),
  workerd: startWorkerd,
};

const results = {};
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

/** The command at `fallbackPath` when that file exists, else `name`, looked up on PATH. */
function resolveCommand(name, fallbackPath) {
  return existsSync(fallbackPath) ? fallbackPath : name;
}

function startServer([command, args], port) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, PORT: String(port) } });
    let output = "";
    const timer = setTimeout(() => fail(new Error(`no READY line within 20s:\n${output}`)), 20_000);

    function fail(error) {
      clearTimeout(timer);
      child.kill();
      reject(error);
    }

    child.on("error", fail);
    child.on("exit", (code) => fail(new Error(`exited with ${code}:\n${output}`)));

    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        output += chunk;
        const readyLine = /READY (\S+)/.exec(output);
        if (!readyLine) return;

        clearTimeout(timer);
        child.removeAllListeners("exit");
        resolve({ url: readyLine[1], stop: () => child.kill() });
      });
    }
  });
}

async function startWorkerd() {
  const workerDir = await mkdtemp(join(tmpdir(), "h3-route-tools-workerd-"));
  const scriptPath = join(workerDir, "worker.mjs");
  await build({
    input: join(runtimeDir, "worker.mjs"),
    platform: "browser",
    resolve: { conditionNames: ["workerd", "worker", "browser", "import", "default"] },
    output: { file: scriptPath, format: "esm" },
    logLevel: "silent",
  });

  const miniflare = new Miniflare({
    modules: true,
    modulesRoot: workerDir,
    scriptPath,
    compatibilityDate: "2026-07-30",
  });
  const url = await miniflare.ready;

  return {
    url: url.href,
    stop: async () => {
      await miniflare.dispose();
      await rm(workerDir, { recursive: true, force: true });
    },
  };
}
