import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import { addBuildPlugin, addTypeTemplate, updateTemplates, useLogger } from "@nuxt/kit";
import type { Nuxt, NuxtHooks } from "@nuxt/schema";
import { resolveModulePath } from "exsolve";
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";
import { addRoute, createRouter, findRoute, routeNodeKeys } from "rou3";
import { transformSync } from "rolldown/utils";

import { extractInputSchemas } from "./extract.ts";
import type { SchemaExtraction } from "./extract.ts";
import { fileNamer, positionOf } from "./link.ts";
import { schemaMacro } from "./macro.ts";
import type { RouteSchemas, ServerOnlyName, UnreadRecord } from "./macro.ts";
import { refusedSchemas, renderRouteModule, renderSchemaModule } from "./render.ts";
import type { RefusedSchema } from "./render.ts";

type ServerImports = Parameters<NuxtHooks["nitro:config"]>[0]["imports"];
type AppImports = Parameters<NuxtHooks["imports:context"]>[0];
type Imports = Awaited<ReturnType<AppImports["getImports"]>>;

const DIR = "route-tools/schemas";
const TYPES = "route-tools/schemas.d.ts";

type Entry = {
  readonly module?: string;
  readonly operation?: string;
  readonly unread?: string;
};

/** A route's client module, why its operations without schemas could not be read, and the names its files leave to the auto-imports, each with where it is used. */
export interface GeneratedRoute extends Omit<RouteSchemas, "serverOnly"> {
  readonly globals: readonly ServerOnlyName[];
}

interface ReadFile {
  readonly code: string;
  readonly extraction: SchemaExtraction;
  readonly rendered: Map<string, ReturnType<typeof renderSchemaModule>>;
}

/** The client schemas of an app's routes: the templates by filename, each route's module, the unread records and the build warnings. */
export interface Generation {
  readonly templates: ReadonlyMap<string, string>;
  readonly routes: ReadonlyMap<string, GeneratedRoute>;
  readonly records: readonly UnreadRecord[];
  readonly refused: readonly string[];
  /** The files read, by route and path, for the next generation to reuse while their contents stay the same. */
  readonly files: ReadonlyMap<string, ReadFile>;
  /** The transformed `.mjs` of each `.ts` module, by its source. */
  readonly scripts: ReadonlyMap<string, string>;
}

/**
 * Generates the client schemas, a module per route path of each endpoint or record file (`#build/route-tools/schemas/files/`) and one per route (`#build/route-tools/schemas/routes/`) with their types, and registers the build plugin for `useEndpointSchemas`.
 * Imports are kept as written, relative ones made absolute, so the builder and Nuxt resolve and protect them as app code. A schema the extraction cannot read is left out with a build warning. A name a schema uses that only the server auto-imports is reported at each `useEndpointSchemas` call of its route.
 * The schemas are generated with the app's first templates, then again after each nitro build during dev, which regenerates their templates when their contents changed.
 *
 * @example
 * setupClientSchemas(nuxt, { routes: () => typedRoutes(useNitro()), records: () => registeredRecords(useNitro()), runtime, autoImported: true });
 */
export function setupClientSchemas(
  nuxt: Nuxt,
  {
    routes,
    records,
    runtime,
    autoImported,
  }: {
    routes: () => ServedRoute[];
    records: () => RegisteredRecord[];
    runtime: string;
    autoImported: boolean;
  },
): void {
  const logger = useLogger("route-tools");
  let current: Generation | undefined;
  // Whether the templates changed
  const refresh = (): boolean => {
    const next = generateClientSchemas(nuxt, {
      routes: routes(),
      records: records(),
      previous: current,
    });
    const reported = new Set(current?.refused);
    for (const message of next.refused) if (!reported.has(message)) logger.warn(message);
    const changed = !current || !sameEntries(current.templates, next.templates);
    current = next;
    return changed;
  };

  let appImports: AppImports | undefined;
  let serverImports: ServerImports;
  nuxt.hook("imports:context", (context) => {
    appImports = context;
  });
  nuxt.hook("nitro:config", (config) => {
    serverImports = config.imports;
  });
  // The names the server auto-imports and the app does not, from the lists Nuxt keeps of both
  let serverOnly: ReadonlySet<string> = new Set();
  let lists: readonly (Imports | undefined)[] = [];
  const readServerOnly = async () => {
    const server =
      !serverImports || serverImports.autoImport === false
        ? undefined
        : await nuxt.serverBuild.imports?.();
    const app = await appImports?.getImports();
    if (lists.length > 0 && server === lists[0] && app === lists[1]) return;
    lists = [server, app];
    const shared = new Set((app ?? []).map(({ as, name }) => as ?? name));
    serverOnly = new Set(
      (server ?? []).map(({ as, name }) => as ?? name).filter((name) => !shared.has(name)),
    );
  };

  nuxt.hook("app:templates", async (app) => {
    if (!current) refresh();
    await readServerOnly();
    for (const [filename, contents] of current!.templates) {
      app.templates.push({ filename, write: true, dependsOn: [], getContents: () => contents });
    }
  });
  addTypeTemplate(
    {
      filename: TYPES,
      dependsOn: [],
      getContents: () => {
        const entries = [...(current?.routes ?? [])].map(
          ([path, { module }]) =>
            `    ${JSON.stringify(path)}: typeof import(${JSON.stringify(`./${module.slice("#build/route-tools/".length)}`)}).default;`,
        );
        return [
          "// Generated by h3-route-tools/nuxt. Do not edit.",
          'declare module "h3-route-tools/nuxt/runtime" {',
          "  interface EndpointSchemas {",
          ...entries,
          "  }",
          "}",
          "export {};",
          "",
        ].join("\n");
      },
    },
    { nuxt: true },
  );
  if (nuxt.options.dev) {
    // One regeneration at a time, then one more for the builds that changed the schemas meanwhile
    let pending: Promise<void> | undefined;
    let stale = false;
    const update = (): Promise<void> => {
      if (pending) {
        stale = true;
        return pending;
      }
      pending = (async () => {
        try {
          do {
            stale = false;
            await updateTemplates({
              filter: ({ filename }) => filename === TYPES || filename.startsWith(`${DIR}/`),
            });
          } while (stale);
        } finally {
          pending = undefined;
        }
      })();
      return pending;
    };
    // nitro rescans its routes before each build, so they are current once it compiled
    nuxt.hook("nitro:init", (nitro) => {
      nitro.hooks.hook("compiled", async () => {
        await readServerOnly();
        if (refresh()) await update();
      });
    });
  }
  addBuildPlugin(
    schemaMacro({
      runtime,
      autoImported,
      name: fileNamer(nuxt),
      route: (path) => {
        const route = current?.routes.get(path);
        if (!route) return undefined;
        const { globals, ...schemas } = route;
        return { ...schemas, serverOnly: globals.filter(({ name }) => serverOnly.has(name)) };
      },
      pattern: (path) => (current ? patternOf(current, path) : undefined),
      record: (path) => mountOf(current?.records ?? [], path),
      warn: (message) => logger.warn(message),
    }),
  );
}

/**
 * Generates the client schemas of `routes` and `records`. From the `previous` generation, it reuses the reads of the files whose contents are the same and the transforms of the modules whose source is.
 *
 * @example
 * const generation = generateClientSchemas(nuxt, { routes: typedRoutes(nitro), records: registeredRecords(nitro), previous });
 */
export function generateClientSchemas(
  nuxt: Nuxt,
  {
    routes,
    records,
    previous,
  }: {
    routes: readonly ServedRoute[];
    records: readonly RegisteredRecord[];
    previous?: Generation | undefined;
  },
): Generation {
  const { rootDir } = nuxt.options;
  const fileName = fileNamer(nuxt);
  const templates = new Map<string, string>();
  const scripts = new Map<string, string>();
  // A `.ts` module for the types and its `.mjs` for the builders, transformed with Nuxt's own oxc options
  const script = (path: string, contents: string) => {
    let code = scripts.get(contents) ?? previous?.scripts.get(contents);
    if (code === undefined) {
      const result = transformSync(`${path}.ts`, contents, {
        tsconfig: false,
        ...nuxt.options.oxc?.transform.options,
        lang: "ts",
      });
      if (result.errors.length > 0) {
        throw new Error(`${path}.ts: ${result.errors.map(({ message }) => message).join(", ")}`);
      }
      code = result.code;
    }
    scripts.set(contents, code);
    templates.set(`${path}.ts`, contents);
    templates.set(`${path}.mjs`, code);
  };
  const refused: string[] = [];
  const unreadRecords: UnreadRecord[] = [];
  const globalsOf = new Map<string, ServerOnlyName[]>();
  const read = new Map<string, ReadFile>();
  const files = new Map<
    string,
    {
      extraction: SchemaExtraction;
      module: (path: string) => string;
      unread: (path: string) => string | undefined;
    }
  >();

  const readFile = (
    file: string,
    { route, record = false }: { route: string; record?: boolean },
  ) => {
    const key = `${record ? "record" : "route"}\0${route}\0${file}`;
    const known = files.get(key);
    if (known) return known;
    const code = readFileSync(file, "utf8");
    const reused = previous?.files.get(key);
    const { extraction, rendered } =
      reused?.code === code
        ? reused
        : { extraction: extractInputSchemas(code, file, { route, record }), rendered: new Map() };
    read.set(key, { code, extraction, rendered });
    const at = (offset: number) => fileName(file, positionOf(code, offset));
    // One warning for the parts left out for the same reason, such as an unread `validate`
    const grouped = new Map<string, RefusedSchema[]>();
    for (const item of refusedSchemas(extraction)) {
      const key = [item.path, item.method, item.at, item.reason].join("\0");
      grouped.set(key, [...(grouped.get(key) ?? []), item]);
    }
    for (const [item, ...more] of grouped.values()) {
      const { path, method, reason } = item!;
      refused.push(message(more.length > 0 ? { path, method, reason } : item!, at(item!.at)));
    }
    for (const item of extraction.unread) {
      if (item.record)
        unreadRecords.push({ mount: item.path, reason: `${at(item.at)}: ${item.reason}` });
    }
    // A module per path of the file, so a route ships only its own schemas
    const modules = new Map<string, string>();
    const module = (path: string) => {
      const known = modules.get(path);
      if (known) return known;
      const name = hash(`${key}\0${path}`);
      let schemas = rendered.get(path);
      if (!schemas) {
        schemas = renderSchemaModule(extraction, {
          path,
          code,
          file: relative(rootDir, file),
          // Imported as written, a relative path made absolute since the module lives in the build dir
          resolve: ({ source }) => (source.startsWith(".") ? join(dirname(file), source) : source),
        });
        rendered.set(path, schemas);
      }
      script(`${DIR}/files/${name}`, schemas.code);
      // Reported at each call of the route, as its module fails to load in the app
      globalsOf.set(
        `../files/${name}`,
        [...schemas.globals].map(([global, offset]) => ({ name: global, where: at(offset) })),
      );
      modules.set(path, `../files/${name}`);
      return `../files/${name}`;
    };
    const unread = (path: string) => {
      const found = extraction.unread.find((item) => !item.record && item.path === path);
      return found && `${at(found.at)}: ${found.reason}`;
    };
    const entry = { extraction, module, unread };
    files.set(key, entry);
    return entry;
  };

  // The operations serving each route: the first file of a route and method, as the route types read them, then the methods of record paths no file without a method suffix takes
  const served = new Map<string, Map<string, Entry>>();
  const firsts = new Map<string, Map<string, string>>();
  for (const { route, method, handler } of routes) {
    const methods = firsts.get(route) ?? new Map<string, string>();
    firsts.set(route, methods);
    if (!methods.has(method)) methods.set(method, handler);
  }
  for (const [route, methods] of firsts) {
    const operations = new Map<string, Entry>();
    served.set(route, operations);
    let any: { module: string; declared: readonly string[] } | undefined;
    for (const [method, handler] of methods) {
      const file = existsSync(handler) ? readFile(handler, { route }) : undefined;
      const own = (file?.extraction.operations ?? []).filter(({ path }) => path === route);
      const declared = own.map((operation) => operation.method);
      const unread = file?.unread(route);
      if (method === "") {
        any = file && { module: file.module(route), declared };
        if (declared.length === 0) operations.set("ALL", unread ? { unread } : {});
        continue;
      }
      // A plain handler or an unread endpoint serves the method without schemas
      if (own.length === 0) {
        operations.set(method, unread ? { unread } : {});
        continue;
      }
      // The ALL of an endpoint answering every method, not the schemas its methods share
      const operation = [method, method === "HEAD" ? "GET" : "", "ALL"].find((key) =>
        own.some((item) => item.method === key && !item.shared),
      );
      // An endpoint not answering the method has none, as the router answers 405
      if (operation) operations.set(method, { module: file!.module(route), operation });
    }
    for (const method of any?.declared ?? []) {
      if (!operations.has(method)) {
        operations.set(method, { module: any!.module, operation: method });
      }
    }
  }
  const taken = new Set(
    [...firsts].flatMap(([route, methods]) => (methods.has("") ? routeNodeKeys(route) : [])),
  );
  for (const { route, specifier } of records) {
    const file = isAbsolute(specifier)
      ? specifier
      : resolveModulePath(specifier, { from: pathToFileURL(`${rootDir}/`), try: true });
    if (!file || !existsSync(file)) {
      refused.push(`client schemas left out: record '${route}': '${specifier}' does not resolve`);
      unreadRecords.push({ mount: route, reason: `'${specifier}' does not resolve` });
      continue;
    }
    const { module, extraction, unread } = readFile(file, { route, record: true });
    const serve = (path: string, method: string, entry: Entry) => {
      if (routeNodeKeys(path).some((key) => taken.has(key))) return;
      const operations = served.get(path) ?? new Map<string, Entry>();
      served.set(path, operations);
      if (!operations.has(method)) operations.set(method, entry);
    };
    for (const { path, method } of extraction.operations) {
      serve(path, method, { module: module(path), operation: method });
    }
    // An unread endpoint of the record still serves its path, under ALL since its methods are unknown
    for (const { path, record } of extraction.unread) {
      if (!record) serve(path, "ALL", { unread: unread(path) });
    }
  }

  const generated = new Map<string, GeneratedRoute>();
  for (const [route, operations] of served) {
    const path = `${DIR}/routes/${hash(route)}`;
    script(
      path,
      renderRouteModule([...operations].map(([method, entry]) => ({ method, ...entry }))),
    );
    const fileModules = new Set([...operations.values()].flatMap(({ module }) => module ?? []));
    generated.set(route, {
      module: `#build/${path}`,
      globals: [...fileModules].flatMap((module) => globalsOf.get(module) ?? []),
      unread: Object.fromEntries(
        [...operations].flatMap(([method, { unread }]) => (unread ? [[method, unread]] : [])),
      ),
    });
  }
  return {
    templates,
    routes: generated,
    records: unreadRecords,
    refused,
    files: read,
    scripts,
  };
}

function sameEntries(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
}

// The innermost unread record mounted over a path
function mountOf(records: readonly UnreadRecord[], path: string): UnreadRecord | undefined {
  return records
    .filter(({ mount }) => mount === "/" || path === mount || path.startsWith(`${mount}/`))
    .reduce<UnreadRecord | undefined>(
      (inner, item) => (inner && inner.mount.length >= item.mount.length ? inner : item),
      undefined,
    );
}

function message(
  { path, method, part, mediaType, reason }: Omit<RefusedSchema, "at">,
  file: string,
): string {
  const where = [file, path, method, part, mediaType].filter(Boolean).join(" ");
  return `client schema left out: ${where}: ${reason}`;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

const routers = new WeakMap<Generation, ReturnType<typeof createRouter<string>>>();

// The route pattern a filled path matches, as the router matches it
function patternOf(generation: Generation, path: string): string | undefined {
  let router = routers.get(generation);
  if (!router) {
    router = createRouter<string>();
    for (const route of generation.routes.keys()) addRoute(router, "", route, route);
    routers.set(generation, router);
  }
  return findRoute(router, "", path)?.data;
}
