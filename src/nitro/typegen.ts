import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative } from "node:path";

import type { RegisteredRecord } from "./register.ts";
import type { ServedRoute } from "./routes.ts";

const TYPES_MODULE = "h3-route-tools/nitro";
const TS_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".tsx"]);

/**
 * Writes the generated types for the routes and the registered records, rewriting a file only when its content changes and removing a file that is no longer generated. Resolves to the files it changed.
 *
 * @example
 * await writeTypes(getServedRoutes(nitro), { buildDir: nitro.options.buildDir, records });
 */
export async function writeTypes(
  routes: readonly ServedRoute[],
  { buildDir, records = [] }: { buildDir: string; records?: readonly RegisteredRecord[] },
): Promise<string[]> {
  const files = resolveTypesFiles({ buildDir });
  const from = dirname(files.declarations);

  const sources: [string, string | undefined][] = [
    [files.declarations, renderDeclarations(routes, { from, records })],
    [files.checks, renderChecks(routes, { from, records })],
  ];
  const changed = await Promise.all(
    sources.map(async ([file, source]) => ((await syncFile(file, { source })) ? [file] : [])),
  );

  return changed.flat();
}

/**
 * The files the generated types are written to, in the `types` dir of nitro's build dir.
 *
 * @example
 * const { declarations, checks } = resolveTypesFiles({ buildDir: nitro.options.buildDir });
 */
export function resolveTypesFiles({ buildDir }: { buildDir: string }): {
  declarations: string;
  checks: string;
} {
  const dir = join(buildDir, "types");

  return { declarations: join(dir, "route-tools.d.ts"), checks: join(dir, "route-tools.check.ts") };
}

/**
 * The declarations registering the routes and the registered records with `EndpointRoutes`, imported relative to `from`. `typesModule` is the module exporting `NitroRoutes` and `RegisteredRoutes` as `h3-route-tools/nitro` does, itself by default, which the header names as the generator.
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
  const registeredTypes = records.map(
    ({ route, specifier }) =>
      `RegisteredRoutes<${JSON.stringify(route)}, ${moduleType(specifier, { from })}>`,
  );
  const importedTypes = [
    "NitroRoutes",
    ...(registeredTypes.length > 0 ? ["RegisteredRoutes"] : []),
  ];

  const blocks = [
    `import type { ${importedTypes.join(", ")} } from ${JSON.stringify(typesModule)};`,
    `type Routes = NitroRoutes<${renderRouteFiles(routes, { from })}, ${registeredTypes.join(" & ") || "{}"}>;`,
    `declare module "h3-route-tools/fetch" {\n  interface EndpointRoutes extends Routes {}\n}`,
  ];

  return `${renderHeader(typesModule)}${blocks.join("\n\n")}\n`;
}

/**
 * Renders a module `tsc` reports errors in, or `undefined` when it checks nothing. It checks that:
 *
 * - the `validate.params` schema of every route's endpoint fits its path
 * - the endpoint of every method file answers its method, and declares nothing nitro never routes to it
 * - the default export of every registered record's module is a `defineEndpoints` record
 * - no other route nitro serves takes a path of a record
 *
 * Each module is imported once, as a type alias. TypeScript types the import of a non-TypeScript module, or leaves it untyped as in a declaration file, its import errors ignored. `typesModule` exports `ParamsIssues`, `MethodIssues`, `RecordIssues` and `ShadowIssues`, as `h3-route-tools/nitro` does, which is the default. The header names it as the generator.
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

  const aliases = createModuleAliases();
  const methodFiles = routes.filter(({ method }) => method !== "");
  const importedTypes = [
    ...(methodFiles.length > 0 ? ["MethodIssues"] : []),
    ...(routes.length > 0 ? ["ParamsIssues"] : []),
    ...(records.length > 0 ? ["RecordIssues", "ShadowIssues"] : []),
  ];
  const filesType = records.length > 0 && routes.length > 0 ? "Files" : "{}";

  const checks = [
    ...routes.map(
      ({ route, handler }) =>
        `undefined as unknown satisfies ParamsIssues<${JSON.stringify(route)}, ${aliases.alias(handler)}>;`,
    ),
    ...methodFiles.map(
      ({ route, method, handler }) =>
        `undefined as unknown satisfies MethodIssues<${JSON.stringify(route)}, ${JSON.stringify(method)}, ${aliases.alias(handler)}>;`,
    ),
    ...records.map(
      ({ route, handler, specifier }) =>
        `undefined as unknown satisfies RecordIssues<${JSON.stringify(route)}, ${JSON.stringify(handler)}, ${aliases.alias(specifier)}>;`,
    ),
    ...records.map(({ route, specifier }) => {
      const others = records.filter((other) => other.route !== route).map((other) => other.route);
      const union = [...new Set(others)].map((other) => JSON.stringify(other)).join(" | ");

      return `undefined as unknown satisfies ShadowIssues<${JSON.stringify(route)}, ${aliases.alias(specifier)}, ${filesType}, ${union || "never"}>;`;
    }),
  ];
  const blocks = [
    `import type { ${importedTypes.join(", ")} } from ${JSON.stringify(typesModule)};`,
    aliases.render({ from }),
    ...(filesType === "Files" ? [`type Files = ${renderRouteMethods(routes)};`] : []),
    checks.join("\n"),
  ];

  return `${renderHeader(typesModule)}${blocks.join("\n\n")}\n`;
}

/**
 * The `RouteFiles` type literal of the routes, each handler module imported relative to `from`, the first file of a path and method winning. A handler module TypeScript resolves no types for registers its route without an operation.
 *
 * @example
 * const files = renderRouteFiles(routes, { from: dirname(file) }); // `{ "/notes": { "GET": typeof import("../notes.get.ts"); }; }`
 */
export function renderRouteFiles(
  routes: readonly ServedRoute[],
  { from }: { from: string },
): string {
  const handlersByPath = new Map<string, Map<string, string>>();
  for (const { route, method, handler } of routes) {
    const handlerByMethod = handlersByPath.get(route) ?? new Map<string, string>();
    handlersByPath.set(route, handlerByMethod);
    if (!handlerByMethod.has(method)) handlerByMethod.set(method, handler);
  }
  if (handlersByPath.size === 0) return "{}";

  const pathLines = [...handlersByPath].map(([route, handlerByMethod]) => {
    const methodLines = [...handlerByMethod].map(
      ([method, handler]) => `    ${JSON.stringify(method)}: ${moduleType(handler, { from })};`,
    );

    return `  ${JSON.stringify(route)}: {\n${methodLines.join("\n")}\n  };`;
  });

  return `{\n${pathLines.join("\n")}\n}`;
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

// #region internal

/** The modules a check file imports, each once under an alias, in the order they are named. */
function createModuleAliases(): {
  alias(specifier: string): string;
  render(options: { from: string }): string;
} {
  const aliasBySpecifier = new Map<string, string>();

  return {
    alias(specifier) {
      const known = aliasBySpecifier.get(specifier);
      if (known) return known;
      const name = `Module${aliasBySpecifier.size}`;
      aliasBySpecifier.set(specifier, name);

      return name;
    },
    render({ from }) {
      return [...aliasBySpecifier]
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
  const methodsByPath = new Map<string, Set<string>>();
  for (const { route, method } of routes) {
    methodsByPath.set(route, (methodsByPath.get(route) ?? new Set()).add(method));
  }

  const pathLines = [...methodsByPath].map(
    ([route, methods]) =>
      `  ${JSON.stringify(route)}: ${[...methods].map((method) => JSON.stringify(method)).join(" | ")};`,
  );

  return `{\n${pathLines.join("\n")}\n}`;
}

function renderHeader(typesModule: string): string {
  return `// Generated by ${typesModule}. Do not edit.\n`;
}

async function syncFile(
  file: string,
  { source }: { source: string | undefined },
): Promise<boolean> {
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

// #endregion
