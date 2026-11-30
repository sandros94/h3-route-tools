import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative } from "node:path";

import type { RegisteredRecord } from "./register.ts";
import type { ServedRoute } from "./routes.ts";

const TYPES_MODULE = "h3-route-tools/nitro";
const TS_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".tsx"]);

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
 * The declarations registering the routes and the registered records with `EndpointRoutes`,
 * imported relative to `from`. `typesModule` is the module exporting `NitroRoutes` and
 * `RegisteredRoutes` as `h3-route-tools/nitro` does, itself by default, which the header names as
 * the generator.
 *
 * @example
 * const source = renderDeclarations(routes, { from: dirname(file), records });
 */
export function renderDeclarations(
  routes: readonly ServedRoute[],
  {
    from,
    records = [],
    typesModule = TYPES_MODULE,
  }: { from: string; records?: readonly RegisteredRecord[]; typesModule?: string },
): string {
  const registered = records.map(
    ({ route, specifier }) =>
      `RegisteredRoutes<${JSON.stringify(route)}, ${moduleType(specifier, { from })}>`,
  );
  const names = ["NitroRoutes", ...(registered.length > 0 ? ["RegisteredRoutes"] : [])];
  const blocks = [
    `import type { ${names.join(", ")} } from ${JSON.stringify(typesModule)};`,
    `type Routes = NitroRoutes<${renderRouteFiles(routes, { from })}, ${registered.join(" & ") || "{}"}>;`,
    `declare module "h3-route-tools/fetch" {\n  interface EndpointRoutes extends Routes {}\n}`,
  ];
  return `${header(typesModule)}${blocks.join("\n\n")}\n`;
}

/**
 * A module `tsc` reports errors in. It checks the `validate.params` schema of every route's
 * endpoint against its path, that the endpoint of every method file answers its method and
 * nothing nitro never routes to it, that the default export of every registered record's module
 * is a `defineEndpoints` record, and that no other route nitro serves takes a path of a record.
 * Each module is imported once, as a type alias. The import of a module that is not a TypeScript
 * source is left to TypeScript, which types it or leaves it untyped as it does in a declaration
 * file, its import errors ignored. `undefined` when it checks nothing. `typesModule` is the module
 * exporting `ParamsIssues`, `MethodIssues`, `RecordIssues` and `ShadowIssues` as
 * `h3-route-tools/nitro` does, itself by default, which the header names as the generator.
 *
 * @example
 * const source = renderChecks(routes, { from: dirname(file), records });
 */
export function renderChecks(
  routes: readonly ServedRoute[],
  {
    from,
    records = [],
    typesModule = TYPES_MODULE,
  }: { from: string; records?: readonly RegisteredRecord[]; typesModule?: string },
): string | undefined {
  if (routes.length === 0 && records.length === 0) return undefined;
  const modules = moduleAliases();
  const methodFiles = routes.filter(({ method }) => method !== "");
  const names = [
    ...(methodFiles.length > 0 ? ["MethodIssues"] : []),
    ...(routes.length > 0 ? ["ParamsIssues"] : []),
    ...(records.length > 0 ? ["RecordIssues", "ShadowIssues"] : []),
  ];
  const files = records.length > 0 && routes.length > 0 ? "Files" : "{}";
  const checks = [
    ...routes.map(
      ({ route, handler }) =>
        `undefined as unknown satisfies ParamsIssues<${JSON.stringify(route)}, ${modules.alias(handler)}>;`,
    ),
    ...methodFiles.map(
      ({ route, method, handler }) =>
        `undefined as unknown satisfies MethodIssues<${JSON.stringify(route)}, ${JSON.stringify(method)}, ${modules.alias(handler)}>;`,
    ),
    ...records.map(
      ({ route, handler, specifier }) =>
        `undefined as unknown satisfies RecordIssues<${JSON.stringify(route)}, ${JSON.stringify(handler)}, ${modules.alias(specifier)}>;`,
    ),
    ...records.map(({ route, specifier }) => {
      const others = records.filter((other) => other.route !== route).map((other) => other.route);
      const union = [...new Set(others)].map((other) => JSON.stringify(other)).join(" | ");
      return `undefined as unknown satisfies ShadowIssues<${JSON.stringify(route)}, ${modules.alias(specifier)}, ${files}, ${union || "never"}>;`;
    }),
  ];
  const blocks = [
    `import type { ${names.join(", ")} } from ${JSON.stringify(typesModule)};`,
    modules.render({ from }),
    ...(files === "Files" ? [`type Files = ${renderRouteMethods(routes)};`] : []),
    checks.join("\n"),
  ];
  return `${header(typesModule)}${blocks.join("\n\n")}\n`;
}

/**
 * Writes the generated types for the routes and the registered records, rewriting a file only
 * when its content changes and removing a file that is no longer generated. Resolves to the files
 * it changed.
 *
 * @example
 * await writeTypes(servedRoutes(nitro), { buildDir: nitro.options.buildDir, records });
 */
export async function writeTypes(
  routes: readonly ServedRoute[],
  { buildDir, records = [] }: { buildDir: string; records?: readonly RegisteredRecord[] },
): Promise<string[]> {
  const files = typesFiles({ buildDir });
  const from = dirname(files.declarations);
  const sources: [string, string | undefined][] = [
    [files.declarations, renderDeclarations(routes, { from, records })],
    [files.checks, renderChecks(routes, { from, records })],
  ];
  const changed = await Promise.all(
    sources.map(async ([file, source]) => ((await sync(file, { source })) ? [file] : [])),
  );
  return changed.flat();
}

/**
 * The `RouteFiles` type literal of the routes, each handler module imported relative to `from`,
 * the first file of a path and method winning. A handler module TypeScript resolves no types for
 * registers its route without an operation.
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
      ([method, handler]) => `    ${JSON.stringify(method)}: ${moduleType(handler, { from })};`,
    );
    return `  ${JSON.stringify(route)}: {\n${entries.join("\n")}\n  };`;
  });
  return `{\n${paths.join("\n")}\n}`;
}

/** The modules a check file imports, each once under an alias, in the order they are named. */
function moduleAliases(): {
  alias(specifier: string): string;
  render(options: { from: string }): string;
} {
  const aliases = new Map<string, string>();
  return {
    alias(specifier) {
      const known = aliases.get(specifier);
      if (known) return known;
      const name = `Module${aliases.size}`;
      aliases.set(specifier, name);
      return name;
    },
    render({ from }) {
      return [...aliases]
        .map(([specifier, name]) => {
          const ignore = TS_EXTENSIONS.has(extname(specifier))
            ? ""
            : "// @ts-ignore TypeScript decides whether it resolves types for this module\n";
          return `${ignore}type ${name} = ${moduleType(specifier, { from })};`;
        })
        .join("\n");
    },
  };
}

/** The type literal of the registered methods of each route, `""` for every method. */
function renderRouteMethods(routes: readonly ServedRoute[]): string {
  const byPath = new Map<string, Set<string>>();
  for (const { route, method } of routes) {
    byPath.set(route, (byPath.get(route) ?? new Set()).add(method));
  }
  const paths = [...byPath].map(
    ([route, methods]) =>
      `  ${JSON.stringify(route)}: ${[...methods].map((method) => JSON.stringify(method)).join(" | ")};`,
  );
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
