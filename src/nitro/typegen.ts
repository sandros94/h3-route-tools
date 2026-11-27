import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative } from "node:path";

import type { ResolvedOptions } from "./options.ts";
import type { RegisteredRecord } from "./register.ts";
import type { ServedRoute } from "./routes.ts";

const TYPES_MODULE = "h3-route-tools/nitro";
const TS_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".tsx"]);
const JS_TYPES: Record<string, readonly string[]> = {
  ".js": [".ts", ".tsx", ".d.ts"],
  ".jsx": [".tsx", ".d.ts"],
  ".mjs": [".mts", ".d.mts"],
  ".cjs": [".cts", ".d.cts"],
};
const IMPLICIT_TYPES = [".ts", ".tsx", ".d.ts"];

/**
 * The files the generated types are written to, in the `types` dir of nitro's build dir.
 *
 * @example
 * const { declarations, checks } = typesFiles({ buildDir: nitro.options.buildDir });
 */
export function typesFiles({ buildDir }: { buildDir: string }): {
  declarations: string;
  checks: string;
} {
  const dir = join(buildDir, "types");
  return { declarations: join(dir, "route-tools.d.ts"), checks: join(dir, "route-tools.check.ts") };
}

/**
 * The declarations registering the routes and the registered records with `EndpointRoutes`, and
 * their fetchdts tree as `FetchdtsRoutes` with `fetchdts`, imported relative to `from`. `undefined`
 * when both are off. `typesModule` is the module exporting `NitroRoutes`, `RegisteredRoutes` and
 * `FetchdtsRoutes` as `h3-route-tools/nitro` does, itself by default, which the header names as
 * the generator.
 *
 * @example
 * const source = renderDeclarations(routes, { from: dirname(file), types: { routes: true, fetchdts: false }, records });
 */
export function renderDeclarations(
  routes: readonly ServedRoute[],
  {
    from,
    types,
    records = [],
    typesModule = TYPES_MODULE,
  }: {
    from: string;
    types: ResolvedOptions["types"];
    records?: readonly RegisteredRecord[];
    typesModule?: string;
  },
): string | undefined {
  if (!types.routes && !types.fetchdts) return undefined;
  const imports = [
    `import type { NitroRoutes, RegisteredRoutes } from ${JSON.stringify(typesModule)};`,
  ];
  if (types.fetchdts) imports.push(`import type { ToFetchdts } from "h3-route-tools/fetchdts";`);
  const registered = records.map(
    ({ route, specifier }) =>
      `RegisteredRoutes<${JSON.stringify(route)}, ${moduleType(specifier, { from })}>`,
  );
  const blocks = [
    imports.join("\n"),
    `type Routes = NitroRoutes<${renderRouteFiles(routes, { from })}, ${registered.join(" & ") || "{}"}>;`,
  ];
  if (types.routes) {
    blocks.push(
      `declare module "h3-route-tools/fetch" {\n  interface EndpointRoutes extends Routes {}\n}`,
    );
  }
  if (types.fetchdts) {
    blocks.push(
      `declare module ${JSON.stringify(typesModule)} {\n  interface FetchdtsRoutes extends ToFetchdts<Routes> {}\n}`,
    );
  }
  return `${header(typesModule)}${blocks.join("\n\n")}\n`;
}

/**
 * A module `tsc` reports errors in: it checks the `validate.params` schema of every route's
 * endpoint against its path unless `params` is off, the handler modules TypeScript resolves no
 * types for left out, and that the default export of every registered record's module is a
 * `defineEndpoints` record. `undefined` when it checks nothing.
 * `typesModule` is the module exporting `ParamsIssues` and `RecordIssues` as
 * `h3-route-tools/nitro` does, itself by default, which the header names as the generator.
 *
 * @example
 * const source = renderChecks(routes, { from: dirname(file), params: "error", records });
 */
export function renderChecks(
  routes: readonly ServedRoute[],
  {
    from,
    params,
    records = [],
    typesModule = TYPES_MODULE,
  }: {
    from: string;
    params: ResolvedOptions["checks"]["params"];
    records?: readonly RegisteredRecord[];
    typesModule?: string;
  },
): string | undefined {
  if (params === "off" && records.length === 0) return undefined;
  const checked = params === "off" ? [] : routes.filter(({ handler }) => hasTypes(handler));
  const names = [
    ...(params === "off" ? [] : ["ParamsIssues"]),
    ...(records.length > 0 ? ["RecordIssues"] : []),
  ];
  const checks = [
    ...checked.map(
      ({ route, handler }) =>
        `undefined as unknown satisfies ParamsIssues<${JSON.stringify(route)}, ${moduleType(handler, { from })}>;`,
    ),
    ...records.map(
      ({ route, handler, specifier }) =>
        `undefined as unknown satisfies RecordIssues<${JSON.stringify(route)}, ${JSON.stringify(handler)}, ${moduleType(specifier, { from })}>;`,
    ),
  ];
  return `${header(typesModule)}import type { ${names.join(", ")} } from ${JSON.stringify(typesModule)};\n\n${checks.join("\n")}\n`;
}

/**
 * Writes the generated types for the routes and the registered records, rewriting a file only when its content changes and
 * removing a file that is no longer generated. Resolves to the files it changed.
 *
 * @example
 * await writeTypes(servedRoutes(nitro), { buildDir: nitro.options.buildDir, options });
 */
export async function writeTypes(
  routes: readonly ServedRoute[],
  {
    buildDir,
    options,
    records = [],
  }: { buildDir: string; options: ResolvedOptions; records?: readonly RegisteredRecord[] },
): Promise<string[]> {
  const files = typesFiles({ buildDir });
  const from = dirname(files.declarations);
  const declarations = renderDeclarations(routes, { from, types: options.types, records });
  const checked = declarations === undefined ? [] : records;
  const sources: [string, string | undefined][] = [
    [files.declarations, declarations],
    [files.checks, renderChecks(routes, { from, params: options.checks.params, records: checked })],
  ];
  const changed = await Promise.all(
    sources.map(async ([file, source]) => ((await sync(file, { source })) ? [file] : [])),
  );
  return changed.flat();
}

/**
 * The `RouteFiles` type literal of the routes, each handler module imported relative to `from`,
 * the first file of a path and method winning. A handler module TypeScript resolves no types for
 * is `unknown`, which registers its route without an operation.
 *
 * @example
 * const files = renderRouteFiles(routes, { from: dirname(file) }); // `{ "/notes": { "GET": typeof import("../notes.get.ts"); }; }`
 */
export function renderRouteFiles(
  routes: readonly ServedRoute[],
  { from }: { from: string },
): string {
  const byPath = new Map<string, Map<string, string>>();
  for (const { route, method, handler } of routes) {
    const methods = byPath.get(route) ?? new Map<string, string>();
    byPath.set(route, methods);
    if (!methods.has(method)) methods.set(method, handler);
  }
  if (byPath.size === 0) return "{}";
  const paths = [...byPath].map(([route, methods]) => {
    const entries = [...methods].map(
      ([method, handler]) =>
        `    ${JSON.stringify(method)}: ${hasTypes(handler) ? moduleType(handler, { from }) : "unknown"};`,
    );
    return `  ${JSON.stringify(route)}: {\n${entries.join("\n")}\n  };`;
  });
  return `{\n${paths.join("\n")}\n}`;
}

function header(typesModule: string): string {
  return `// Generated by ${typesModule}. Do not edit.\n`;
}

async function sync(file: string, { source }: { source: string | undefined }): Promise<boolean> {
  const current = await readFile(file, "utf8").catch(() => undefined);
  if (current === source) return false;
  if (source === undefined) {
    await rm(file, { force: true });
    return true;
  }
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, source);
  return true;
}

/**
 * The type of a module by its specifier, an absolute path imported relative to `from`.
 *
 * @example
 * moduleType("/app/server/lib/api.ts", { from: "/app/.nitro/types" }); // 'typeof import("../../server/lib/api.ts")'
 */
export function moduleType(specifier: string, { from }: { from: string }): string {
  if (!isAbsolute(specifier)) return `typeof import(${JSON.stringify(specifier)})`;
  const path = relative(from, specifier).replace(/\\/g, "/");
  return `typeof import(${JSON.stringify(path.startsWith(".") ? path : `./${path}`)})`;
}

/**
 * Whether TypeScript resolves types for the import of a handler file by its path: a TypeScript
 * source, a file outside `node_modules` (JavaScript included, which `allowJs` types, as
 * `nitro/tsconfig` sets it), or in `node_modules` a JavaScript file with the TypeScript source or
 * declaration file TypeScript looks for beside it, or a path without a script extension that
 * TypeScript completes to a `.ts`, `.tsx` or `.d.ts` file. TypeScript loads no JavaScript from
 * `node_modules`. A package specifier is left to TypeScript.
 *
 * @example
 * hasTypes("/app/node_modules/pkg/runtime/handler.mjs"); // true when handler.d.mts is beside it
 */
function hasTypes(handler: string): boolean {
  if (!isAbsolute(handler)) return true;
  const extension = extname(handler);
  if (TS_EXTENSIONS.has(extension)) return true;
  if (!handler.replace(/\\/g, "/").split("/").includes("node_modules")) return true;
  const base = extension in JS_TYPES ? handler.slice(0, -extension.length) : handler;
  return (JS_TYPES[extension] ?? IMPLICIT_TYPES).some((types) => existsSync(base + types));
}
