import { spawn } from "node:child_process";
import { deepStrictEqual, ok } from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { defineOpenAPIHandler } from "h3-route-tools/openapi";

import { openAPIErrors } from "../../test/openapi/oas-validator.ts";
import { app } from "./app.ts";
import { openapi } from "./openapi.ts";

const GENERATOR_MARKERS = [
  "generateOpenAPIDocument",
  "defineOpenAPIHandler",
  "extractComponents",
  "schema-conversion-failed",
  "additionalOperations",
];

const output = new URL(".output/", import.meta.url);
const built = await readFile(new URL("openapi.json", output), "utf8");
const bundle = await readFile(new URL("server.mjs", output), "utf8");

app.get("/_openapi.json", defineOpenAPIHandler({ ...openapi, onDiagnostics: () => {} }));
const jit = await app.request("/_openapi.json");
const served = await jit.text();

deepStrictEqual(openAPIErrors(JSON.parse(served)), [], "the JIT document is valid OAS 3.2");
deepStrictEqual(openAPIErrors(JSON.parse(built)), [], "the built document is valid OAS 3.2");
deepStrictEqual(served, built, "the JIT and built documents are the same");
deepStrictEqual(
  GENERATOR_MARKERS.filter((marker) => bundle.includes(marker)),
  [],
  "the prod bundle ships no generator",
);
ok(bundle.includes("serveStatic"), "the prod bundle serves the built document");

const port = 3000 + Math.floor(Math.random() * 1000);
const server = spawn(process.execPath, [new URL("server.mjs", output).pathname], {
  env: { ...process.env, PORT: String(port) },
  stdio: "ignore",
});
try {
  const res = await poll(`http://localhost:${port}/_openapi.json`);
  deepStrictEqual(
    [res.status, res.headers.get("content-type"), await res.text()],
    [200, "application/json", built],
    "the prod server serves the built document",
  );
  const projects = await fetch(`http://localhost:${port}/projects`);
  deepStrictEqual(projects.status, 200, "the prod server serves the API");
} finally {
  server.kill();
}
console.log(
  `ok   JIT and built documents (${built.length} bytes) valid, prod bundle generator-free`,
);

async function poll(url: string): Promise<Response> {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      return await fetch(url);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`${url} did not answer`);
}
