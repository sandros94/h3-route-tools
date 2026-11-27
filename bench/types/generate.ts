import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    routes: { type: "string", default: "1000" },
    out: { type: "string", default: "generated" },
    perModule: { type: "string", default: "10" },
  },
});

/** Paths each resource registers. */
const PATHS_PER_RESOURCE = 5;

const routes = Number(values.routes);
const perModule = Number(values.perModule);
const resources = Math.ceil(routes / PATHS_PER_RESOURCE);
const outDir = join(import.meta.dirname, values.out);

function schemas(i: number): string {
  const Name = `R${i}`;
  return `
const ${Name} = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(["draft", "active", "archived"]),
  count${i}: z.number(),
  tags: z.array(z.string()),
  createdAt: z.date(),
});
const ${Name}Params = z.object({ id: z.string().min(1) });
const ${Name}Create = z.object({ name: z.string().min(1), status: z.enum(["draft", "active"]).optional(), tags: z.array(z.string()).optional() });
const ${Name}Query = z.object({ limit: z.coerce.number().int().default(20), cursor: z.string().optional(), status${i}: z.enum(["draft", "active", "archived"]).optional() });
`;
}

function endpoints(i: number): string {
  const name = `r${i}`;
  const Name = `R${i}`;
  return `${schemas(i)}
const ${name}List = defineEndpoint({
  get: { validate: { query: ${Name}Query, response: z.array(${Name}) }, handler: () => [] },
  post: {
    validate: { body: ${Name}Create, response: { 201: ${Name}, 422: Problem } },
    handler: () => ({ id: "1", name: "", status: "draft" as const, count${i}: 0, tags: [], createdAt: new Date() }),
  },
});

const ${name}Item = defineEndpoint({
  validate: { params: ${Name}Params },
  get: { validate: { response: { 200: ${Name}, 404: Problem } }, handler: () => ({ id: "1", name: "", status: "draft" as const, count${i}: 0, tags: [], createdAt: new Date() }) },
  patch: { validate: { body: ${Name}Create.partial(), response: ${Name} }, handler: () => ({ id: "1", name: "", status: "draft" as const, count${i}: 0, tags: [], createdAt: new Date() }) },
  delete: { validate: { response: { 204: z.null() } }, handler: () => null },
});

const ${name}Comments = defineEndpoint({
  method: "GET",
  validate: { params: ${Name}Params, query: z.object({ page: z.coerce.number().optional() }) },
  handler: () => [{ id: ${i}, body: "" }],
});

const ${name}Attachments = defineEndpoint({
  method: "POST",
  validate: {
    params: ${Name}Params,
    headers: z.object({ "x-upload-id": z.string() }),
    body: { "multipart/form-data": z.object({ file: z.file(), note: z.string().optional() }) },
    response: { 201: z.object({ size: z.number() }) },
  },
  handler: () => ({ size: 0 }),
});

const ${name}Events = defineEndpoint({ handler: () => ({ ok: true as const }) });
`;
}

function record(i: number): string {
  const name = `r${i}`;
  return `
  "/api/${name}": ${name}List,
  "/api/${name}/:id": ${name}Item,
  "/api/${name}/:id/comments": ${name}Comments,
  "/api/${name}/:id/attachments": ${name}Attachments,
  "/api/${name}/:id/events/**:path": ${name}Events,`;
}

function calls(i: number): string {
  const p = `/api/r${i}`;
  return `
  await $fetch("${p}", { query: { limit: 10 } });
  await $fetch("${p}", { method: "POST", body: { name: "n", tags: ["a"] } });
  await $fetch("${p}/:id", { routerParams: { id: "1" } });
  await $fetch("${p}/:id", { method: "PATCH", routerParams: { id: "1" }, body: { name: "n" } });
  await $fetch("${p}/:id", { method: "DELETE", routerParams: { id: "1" } });
  await $fetch("${p}/:id/comments", { routerParams: { id: "1" }, query: { page: 2 } });
  await $fetch("${p}/:id/attachments", { method: "POST", routerParams: { id: "1" }, headers: { "x-upload-id": "u" }, body: new FormData() });
  await $fetch("${p}/:id/events/**:path", { routerParams: { id: "1", path: "a/b" } });`;
}

function paths(i: number): string {
  const p = `/api/r${i}`;
  return `
  await $fetch("${p}", { query: { limit: 10 } });
  await $fetch("${p}", { method: "POST", body: { name: "n" } });
  await $fetch("${p}/1");
  await $fetch("${p}/1", { method: "PATCH", body: { name: "n" } });
  await $fetch("${p}/1", { method: "DELETE" });
  await $fetch("${p}/1/comments");
  await $fetch("${p}/1/attachments", { method: "POST", headers: { "x-upload-id": "u" }, body: new FormData() });
  await $fetch("${p}/1/events/a/b", { method: "PUT" });`;
}

function fetches(i: number): string {
  const p = `/api/r${i}`;
  return `
  await $fetch("${p}", { method: "GET", query: { limit: 10 } });
  await $fetch("${p}", { method: "POST", body: { name: "n" } });
  await $fetch("${p}/1", { method: "GET" });
  await $fetch("${p}/1", { method: "PATCH", body: { name: "n" } });
  await $fetch("${p}/1", { method: "DELETE" });
  await $fetch("${p}/1/comments", { method: "GET" });
  await $fetch("${p}/1/attachments", { method: "POST", body: new FormData() });
  await $fetch("${p}/1/events/a/b", { method: "PUT" });`;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
}

const modules = range(0, Math.ceil(resources / perModule)).map((m) =>
  range(m * perModule, Math.min(resources, (m + 1) * perModule)),
);

await rm(outDir, { recursive: true, force: true });
await mkdir(join(outDir, "modules"), { recursive: true });

const header = `// Generated by generate.ts, do not edit.\n`;

await Promise.all(
  modules.map((ids, m) =>
    writeFile(
      join(outDir, "modules", `m${m}.ts`),
      `${header}import { defineEndpoint } from "h3-route-tools";
import { z } from "zod";

const Problem = z.object({ message: z.string() });
${ids.map(endpoints).join("")}
export const m${m} = {${ids.map(record).join("")}
};
`,
    ),
  ),
);

await writeFile(
  join(outDir, "schemas.ts"),
  `${header}import { z } from "zod";

const Problem = z.object({ message: z.string() });
${range(0, resources).map(schemas).join("")}
export { Problem };
`,
);

await writeFile(
  join(outDir, "app.ts"),
  `${header}import { defineEndpoints } from "h3-route-tools";
import type { InferRoutes } from "h3-route-tools";

${modules.map((_, m) => `import { m${m} } from "./modules/m${m}.ts";`).join("\n")}

export const endpoints = defineEndpoints({
${modules.map((_, m) => `  ...m${m},`).join("\n")}
});

export type Routes = InferRoutes<typeof endpoints>;
`,
);

await writeFile(
  join(outDir, "ir.check.ts"),
  `${header}import type { Routes } from "./app.ts";

type Resolve<T> = { [K in keyof T]: { [M in keyof T[K]]: { [P in keyof T[K][M]]: T[K][M][P] } } };

export type ResolvedRoutes = Resolve<Routes>;
export const resolved: ResolvedRoutes = null!;
`,
);

await writeFile(
  join(outDir, "projection.check.ts"),
  `${header}import type { TypedFetchInput } from "fetchdts";

import type { Tree } from "../fetchdts-client.ts";

export const paths: TypedFetchInput<Tree>[] = [${range(0, resources)
    .map((i) => `"/api/r${i}/1/events/a"`)
    .join(", ")}];
`,
);

await writeFile(
  join(outDir, "client.check.ts"),
  `${header}import { $fetch } from "../client.ts";

export async function calls() {${range(0, resources).map(calls).join("")}
}
`,
);

await writeFile(
  join(outDir, "client-paths.check.ts"),
  `${header}import { $fetch } from "../client.ts";

export async function paths() {${range(0, resources).map(paths).join("")}
}
`,
);

await writeFile(
  join(outDir, "registry.check.ts"),
  `${header}import { $fetch } from "../registry.ts";

export async function calls() {${range(0, resources).map(calls).join("")}
}
`,
);

await writeFile(
  join(outDir, "fetchdts.check.ts"),
  `${header}import { $fetch } from "../fetchdts-client.ts";

export async function fetches() {${range(0, resources).map(fetches).join("")}
}
`,
);

console.log(
  `${resources} resources, ${resources * PATHS_PER_RESOURCE} paths, ${resources * 8} operations in ${outDir}`,
);
