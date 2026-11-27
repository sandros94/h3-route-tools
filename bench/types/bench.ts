import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";

const run = promisify(execFile);

const { positionals } = parseArgs({ allowPositionals: true });
const sizes = positionals.length > 0 ? positionals.map(Number) : [200, 1000, 2000];

const root = import.meta.dirname;
const perfDir = join(root, ".perf");

/** Each scenario typechecks its files and the modules they import, so its cost includes theirs. */
const scenarios: Record<string, string[]> = {
  "schemas": ["generated/schemas.ts"],
  "endpoints": ["generated/modules/*.ts"],
  "routes": ["generated/app.ts"],
  "ir": ["generated/app.ts", "generated/ir.check.ts"],
  "projection": ["generated/projection.check.ts"],
  "client": ["generated/client.check.ts"],
  "client paths": ["generated/client-paths.check.ts"],
  "registry": ["generated/registry.check.ts"],
  "fetchdts client": ["generated/fetchdts.check.ts"],
  "all": ["generated/**/*.ts", "*.ts"],
};

const metrics = ["Check time", "Total time", "Instantiations", "Memory used"] as const;

async function measure(include: string[]) {
  const config = join(perfDir, "tsconfig.json");
  await writeFile(
    config,
    JSON.stringify({ extends: "../tsconfig.json", include: include.map((file) => `../${file}`) }),
  );
  const { stdout } = await run("tsc", ["-p", config, "--extendedDiagnostics", "--checkers", "1"], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
  }).catch((error: { stdout: string }) => error);
  const values = Object.fromEntries(
    metrics.map((metric) => [metric, stdout.match(new RegExp(`${metric}:\\s+(\\S+)`))?.[1] ?? "?"]),
  );
  const errors = stdout.split("\n").filter((line) => line.includes("error TS"));
  return { ...values, errors: errors.length, firstError: errors[0]?.slice(0, 160) };
}

await mkdir(perfDir, { recursive: true });
const rows: Record<string, unknown>[] = [];
for (const routes of sizes) {
  await run("node", ["generate.ts", "--routes", String(routes)], { cwd: root });
  for (const [scenario, include] of Object.entries(scenarios)) {
    rows.push({ routes, scenario, ...(await measure(include)) });
  }
}
await rm(perfDir, { recursive: true, force: true });
await run("node", ["generate.ts"], { cwd: root });

console.table(rows);
