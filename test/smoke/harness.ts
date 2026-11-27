/*
 * Helpers shared by the route-tools smoke scripts: named checks, child processes, servers on free
 * ports, polling, and reading or grepping what a server or a build produced.
 */
import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

export const DOC_ROUTE = "/_openapi.json";
export const GENERATOR_MARKERS =
  /generateOpenAPIDocument|path-template-conflict|is registered for every method/;

interface Result {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface Checks {
  check(name: string, run: () => Promise<string>): Promise<void>;
  finish(): void;
}

export function createChecks({ skip }: { skip: string }): Checks {
  const skipped = new Set(skip.split(",").filter(Boolean));
  const results: Result[] = [];
  return {
    async check(name, run) {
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
    },
    finish() {
      const failed = results.filter(({ ok }) => !ok).length;
      console.log(`${results.length - failed}/${results.length} passed`);
      process.exitCode = failed > 0 ? 1 : 0;
    },
  };
}

export interface Run {
  readonly code: number | null;
  readonly output: string;
}

export function run(
  command: string,
  args: string[],
  { cwd, env = {} }: { cwd: string; env?: NodeJS.ProcessEnv },
): Promise<Run> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => done({ code, output }));
  });
}

export interface Server {
  readonly url: string;
  readonly output: () => string;
  stop(): Promise<void>;
}

export async function serve(
  command: string,
  args: string[],
  {
    cwd,
    env = {},
    ready = async (url) => (await fetch(url).catch(() => undefined)) !== undefined,
  }: { cwd: string; env?: NodeJS.ProcessEnv; ready?: (url: string) => Promise<boolean> },
): Promise<Server> {
  const port = await freePort();
  let output = "";
  const child = spawn(command, [...args, "--port", String(port)], {
    cwd,
    env: { ...process.env, PORT: String(port), ...env },
    detached: true,
  });
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const stop = async () => {
    if (child.exitCode !== null) return;
    const closed = new Promise((done) => child.on("close", done));
    try {
      process.kill(-child.pid!, "SIGTERM");
    } catch {}
    await Promise.race([closed, sleep(3000)]);
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {}
  };
  const url = `http://localhost:${port}`;
  try {
    await until(() => ready(url), {
      timeout: 60_000,
      what: () => `${command} ${args.join(" ")} to listen:\n${output}`,
    });
  } catch (error) {
    await stop();
    throw error;
  }
  return { url, output: () => output, stop };
}

export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.listen(0, () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? done(address.port) : fail()));
    });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

export async function until(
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

export interface Document {
  readonly paths: Record<string, unknown>;
  readonly servers?: readonly { readonly url: string }[];
}

export async function document(url: string): Promise<Document | undefined> {
  const res = await fetch(`${url}${DOC_ROUTE}`).catch(() => undefined);
  if (!res?.ok || !res.headers.get("content-type")?.includes("json")) return undefined;
  return (await res.json()) as Document;
}

export function expectPaths(
  doc: Document | undefined,
  { expect }: { expect: readonly string[] },
): string {
  if (!doc) throw new Error(`${DOC_ROUTE} is not served`);
  const missing = expect.filter((path) => !Object.hasOwn(doc.paths, path));
  if (missing.length > 0) {
    throw new Error(
      `${DOC_ROUTE} lacks ${missing.join(", ")}, has ${Object.keys(doc.paths).join(", ")}`,
    );
  }
  return `${Object.keys(doc.paths).length} paths`;
}

export async function grepGenerator(dir: string, { root }: { root: string }): Promise<string[]> {
  const found: string[] = [];
  const walk = async (current: string) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.m?js$/.test(entry.name) && GENERATOR_MARKERS.test(await readFile(path, "utf8"))) {
        found.push(path.slice(root.length + 1));
      }
    }
  };
  await walk(dir);
  return found;
}
