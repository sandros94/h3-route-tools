import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  addBuildPlugin,
  addTypeTemplate,
  getLayerDirectories,
  resolveAlias,
  updateTemplates,
  useLogger,
} from "@nuxt/kit";
import type { Nuxt, NuxtHooks } from "@nuxt/schema";
import { resolveModulePath } from "exsolve";
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";
import { MODULE_EXTENSIONS, renderHeader } from "h3-route-tools/nitro/internal";
import { ImpoundPlugin } from "impound";
import type { ImpoundOptions } from "impound";
import { dirname, isAbsolute, join, normalize, relative } from "pathe";
import { transformSync } from "rolldown/utils";
import { addRoute, createRouter, findRoute, routeNodeKeys } from "rou3";

import { extractInputSchemas } from "./extract.ts";
import type { SchemaExtraction } from "./extract.ts";
import { createFileNamer, toPosition } from "./link.ts";
import { createSchemaMacro } from "./macro.ts";
import type { RouteSchemas, ServerOnlyName, UnreadRecord } from "./macro.ts";
import { getRefusedSchemas, renderRouteModule, renderSchemaModule } from "./render.ts";
import type { RefusedSchema } from "./render.ts";

const TEMPLATES_DIR = "route-tools/schemas";
const FILES_DIR = `${TEMPLATES_DIR}/files/`;
const TYPES_TEMPLATE = "route-tools/schemas.d.ts";

/** A route's client module, why its operations without schemas could not be read, and the names its files leave to the auto-imports, each with where it is used. */
export interface GeneratedRoute extends Omit<RouteSchemas, "serverOnly"> {
  readonly globals: readonly ServerOnlyName[];
}

/** The client schemas of an app's routes: the templates by filename, each route's module, the unread records and the build warnings. */
export interface Generation {
  readonly templates: ReadonlyMap<string, string>;
  readonly routes: ReadonlyMap<string, GeneratedRoute>;
  readonly records: readonly UnreadRecord[];
  readonly refused: readonly string[];
  /** The files read, by route and path, for the next generation to reuse while their contents stay the same. */
  readonly files: ReadonlyMap<string, CachedFile>;
  /** The transformed `.mjs` of each `.ts` module, by its source. */
  readonly scripts: ReadonlyMap<string, string>;
}

/**
 * Generates the client schemas, a module per route path of each endpoint or record file (`#build/route-tools/schemas/files/`) and one per route (`#build/route-tools/schemas/routes/`) with their types, and registers the build plugin for `getEndpointSchemas`.
 * The client build refuses direct imports from a layer's server directory in the generated schema modules. Dependencies of those imports follow the app's own rules. A schema the extraction cannot read is left out with a build warning. A name a schema uses that only the server auto-imports is reported at each `getEndpointSchemas` call of its route.
 * The schemas are generated with the app's first templates, then again after each nitro build during dev, which regenerates their templates when their contents changed.
 *
 * @example
 * setupClientSchemas(nuxt, { routes: () => getTypedRoutes(useNitro()), records: () => resolveRegisteredRecords(useNitro()), autoImported: ["getEndpointSchemas"] });
 */
export function setupClientSchemas(
  nuxt: Nuxt,
  {
    routes,
    records,
    autoImported,
  }: {
    routes: () => ServedRoute[];
    records: () => RegisteredRecord[];
    autoImported: readonly string[];
  },
): void {
  const logger = useLogger("route-tools");
  let current: Generation | undefined;

  // Returns whether the templates changed
  const regenerate = (): boolean => {
    const next = generateClientSchemas(nuxt, {
      routes: routes(),
      records: records(),
      previous: current,
    });

    const reported = new Set(current?.refused);
    for (const message of next.refused) if (!reported.has(message)) logger.warn(message);

    const isChanged =
      !current ||
      current.templates.size !== next.templates.size ||
      [...current.templates].some(
        ([filename, contents]) => next.templates.get(filename) !== contents,
      );
    current = next;

    return isChanged;
  };

  let appImportsContext: AppImportsContext | undefined;
  let serverImportsConfig: ServerImportsConfig;
  nuxt.hook("imports:context", (context) => {
    appImportsContext = context;
  });
  nuxt.hook("nitro:config", (config) => {
    serverImportsConfig = config.imports;
  });

  // The names the server auto-imports and the app does not, from the lists Nuxt keeps of both
  let serverOnlyNames: ReadonlySet<string> = new Set();
  let importLists: readonly (ImportList | undefined)[] = [];
  const readServerOnlyNames = async () => {
    const serverImports =
      !serverImportsConfig || serverImportsConfig.autoImport === false
        ? undefined
        : await nuxt.serverBuild.imports?.();
    const appImports = await appImportsContext?.getImports();

    if (
      importLists.length > 0 &&
      serverImports === importLists[0] &&
      appImports === importLists[1]
    ) {
      return;
    }

    importLists = [serverImports, appImports];
    const appNames = new Set((appImports ?? []).map(({ as, name }) => as ?? name));
    serverOnlyNames = new Set(
      (serverImports ?? []).map(({ as, name }) => as ?? name).filter((name) => !appNames.has(name)),
    );
  };

  nuxt.hook("app:templates", async (app) => {
    if (!current) regenerate();
    await readServerOnlyNames();

    for (const [filename, contents] of current!.templates) {
      app.templates.push({ filename, write: true, dependsOn: [], getContents: () => contents });
    }
  });

  addTypeTemplate(
    {
      filename: TYPES_TEMPLATE,
      dependsOn: [],
      getContents: () => {
        const entries = [...(current?.routes ?? [])].map(
          ([path, { module }]) =>
            `    ${JSON.stringify(path)}: typeof import(${JSON.stringify(`./${module.slice("#build/route-tools/".length)}`)}).default;`,
        );
        return [
          renderHeader("h3-route-tools/nuxt"),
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
    let isStale = false;
    const updateSchemaTemplates = (): Promise<void> => {
      if (pending) {
        isStale = true;
        return pending;
      }

      pending = (async () => {
        try {
          do {
            isStale = false;
            await updateTemplates({
              filter: ({ filename }) =>
                filename === TYPES_TEMPLATE || filename.startsWith(`${TEMPLATES_DIR}/`),
            });
          } while (isStale);
        } finally {
          pending = undefined;
        }
      })();

      return pending;
    };

    // nitro rescans its routes before each build, so they are current once it compiled
    nuxt.hook("nitro:init", (nitro) => {
      nitro.hooks.hook("compiled", async () => {
        await readServerOnlyNames();
        if (regenerate()) await updateSchemaTemplates();
      });
    });
  }

  // Nuxt 4.7.1 and 5 alpha.1 encode build templates under #build. Earlier versions
  // encode the path relative to the project root instead.
  const files = join(nuxt.options.buildDir, FILES_DIR);
  const virtualFiles = [`#build/${FILES_DIR}`, relative(nuxt.options.rootDir, files) + "/"].map(
    (path) => `virtual:nuxt:${encodeURIComponent(path)}`,
  );
  const servers = getLayerDirectories(nuxt).map(({ server }) => server);
  const protection: ImpoundOptions = {
    include: [/route-tools(?:\/|%2F)schemas/],
    patterns: [
      [
        (id, importer) => {
          if (!importer.startsWith(files) && !virtualFiles.some((id) => importer.includes(id))) {
            return false;
          }

          const path = normalize(resolveAlias(id, nuxt.options.alias));
          return servers.some((server) => `${path}/`.startsWith(server));
        },
        "A client schema cannot import from a server directory. Move the schema to `shared/` and import it directly.",
      ],
    ],
  };

  addBuildPlugin(
    {
      vite: () => ImpoundPlugin.vite(protection),
      webpack: () => ImpoundPlugin.webpack(protection),
      rspack: () => ImpoundPlugin.rspack(protection),
    },
    { server: false, prepend: true },
  );

  const routers = new WeakMap<Generation, ReturnType<typeof createRouter<string>>>();
  addBuildPlugin(
    createSchemaMacro({
      autoImported,
      name: createFileNamer(nuxt),
      route: (path) => {
        const route = current?.routes.get(path);
        if (!route) return undefined;
        const { globals, ...schemas } = route;
        return { ...schemas, serverOnly: globals.filter(({ name }) => serverOnlyNames.has(name)) };
      },
      // The route pattern a filled path matches, as the router matches it
      pattern: (path) => {
        if (!current) return undefined;

        let router = routers.get(current);
        if (!router) {
          router = createRouter<string>();
          for (const route of current.routes.keys()) addRoute(router, "", route, route);
          routers.set(current, router);
        }

        return findRoute(router, "", path)?.data;
      },
      record: (path) =>
        (current?.records ?? [])
          .filter(({ mount }) => mount === "/" || path === mount || path.startsWith(`${mount}/`))
          .reduce<UnreadRecord | undefined>(
            (inner, unread) =>
              inner && inner.mount.length >= unread.mount.length ? inner : unread,
            undefined,
          ),
      warn: (message) => logger.warn(message),
    }),
  );
}

// #region internal

type ServerImportsConfig = Parameters<NuxtHooks["nitro:config"]>[0]["imports"];
type AppImportsContext = Parameters<NuxtHooks["imports:context"]>[0];
type ImportList = Awaited<ReturnType<AppImportsContext["getImports"]>>;

type ServedOperation = {
  readonly module?: string;
  readonly operation?: string;
  readonly unread?: string;
};

interface CachedFile {
  readonly code: string;
  readonly extraction: SchemaExtraction;
  readonly rendered: Map<string, ReturnType<typeof renderSchemaModule>>;
}

/**
 * Generates the client schemas of `routes` and `records`. From the `previous` generation, it reuses the reads of the files whose contents are the same and the transforms of the modules whose source is.
 *
 * @internal
 * @example
 * const generation = generateClientSchemas(nuxt, { routes: getTypedRoutes(nitro), records: resolveRegisteredRecords(nitro), previous });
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
  const nameFile = createFileNamer(nuxt);
  const templates = new Map<string, string>();
  const scripts = new Map<string, string>();

  // A `.ts` module for the types and its `.mjs` for the builders, transformed with Nuxt's own oxc options
  const addScript = (path: string, contents: string) => {
    let code = scripts.get(contents) ?? previous?.scripts.get(contents);
    if (code === undefined) {
      const transformed = transformSync(`${path}.ts`, contents, {
        tsconfig: false,
        ...nuxt.options.oxc?.transform.options,
        lang: "ts",
      });

      if (transformed.errors.length > 0) {
        const errors = transformed.errors.map(({ message }) => message).join(", ");
        throw new Error(`${path}.ts: ${errors}`);
      }

      code = transformed.code;
    }

    scripts.set(contents, code);
    templates.set(`${path}.ts`, contents);
    templates.set(`${path}.mjs`, code);
  };

  const refused: string[] = [];
  const unreadRecords: UnreadRecord[] = [];
  const globalsByModule = new Map<string, ServerOnlyName[]>();
  const cachedFiles = new Map<string, CachedFile>();
  const endpointFiles = new Map<
    string,
    {
      extraction: SchemaExtraction;
      resolveModule: (path: string) => string;
      getUnreadReason: (path: string) => string | undefined;
    }
  >();
  const readEndpointFile = (
    file: string,
    { route, record = false }: { route: string; record?: boolean },
  ) => {
    const fileKey = `${record ? "record" : "route"}\0${route}\0${file}`;
    const known = endpointFiles.get(fileKey);
    if (known) return known;

    const code = readFileSync(file, "utf8");
    const reused = previous?.files.get(fileKey);
    const { extraction, rendered } =
      reused?.code === code
        ? reused
        : { extraction: extractInputSchemas(code, file, { route, record }), rendered: new Map() };
    cachedFiles.set(fileKey, { code, extraction, rendered });
    const locate = (offset: number) => nameFile(file, toPosition(code, offset));

    // One warning for the parts left out for the same reason, such as an unread `validate`
    const grouped = new Map<string, RefusedSchema[]>();
    for (const refusal of getRefusedSchemas(extraction)) {
      const key = [refusal.path, refusal.method, refusal.at, refusal.reason].join("\0");
      grouped.set(key, [...(grouped.get(key) ?? []), refusal]);
    }

    for (const [refusal, ...more] of grouped.values()) {
      const { path, method, part, mediaType, reason, at } = refusal!;
      const where = [locate(at), path, method, ...(more.length > 0 ? [] : [part, mediaType])]
        .filter(Boolean)
        .join(" ");
      refused.push(`client schema left out: ${where}: ${reason}`);
    }

    for (const endpoint of extraction.unread) {
      if (endpoint.record) {
        unreadRecords.push({
          mount: endpoint.path,
          reason: `${locate(endpoint.at)}: ${endpoint.reason}`,
        });
      }
    }

    // A module per path of the file, so a route ships only its own schemas
    const modules = new Map<string, string>();
    const resolveModule = (path: string) => {
      const knownModule = modules.get(path);
      if (knownModule) return knownModule;

      const name = hash(`${fileKey}\0${path}`);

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

      addScript(`${FILES_DIR}${name}`, schemas.code);
      // Reported at each call of the route, as reading them throws in the app
      globalsByModule.set(
        `../files/${name}`,
        [...schemas.globals].map(([global, offset]) => ({ name: global, where: locate(offset) })),
      );
      modules.set(path, `../files/${name}`);

      return `../files/${name}`;
    };

    const getUnreadReason = (path: string) => {
      const endpoint = extraction.unread.find((unread) => !unread.record && unread.path === path);
      return endpoint && `${locate(endpoint.at)}: ${endpoint.reason}`;
    };

    const endpointFile = { extraction, resolveModule, getUnreadReason };
    endpointFiles.set(fileKey, endpointFile);

    return endpointFile;
  };

  // The operations serving each route: the first file of a route and method, as the route types read them, then the methods of record paths no file without a method suffix takes
  const served = new Map<string, Map<string, ServedOperation>>();

  const firstHandlers = new Map<string, Map<string, string>>();
  for (const { route, method, handler } of routes) {
    const handlers = firstHandlers.get(route) ?? new Map<string, string>();
    firstHandlers.set(route, handlers);
    if (!handlers.has(method)) handlers.set(method, handler);
  }

  for (const [route, handlers] of firstHandlers) {
    const operations = new Map<string, ServedOperation>();
    served.set(route, operations);

    let methodless: { module: string; declared: readonly string[] } | undefined;
    for (const [method, handler] of handlers) {
      const file = existsSync(handler) ? readEndpointFile(handler, { route }) : undefined;
      const own = (file?.extraction.operations ?? []).filter(({ path }) => path === route);
      const declared = own.map((operation) => operation.method);
      const unread = file?.getUnreadReason(route);

      if (method === "") {
        methodless = file && { module: file.resolveModule(route), declared };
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
        own.some((ownOperation) => ownOperation.method === key && !ownOperation.shared),
      );
      // An endpoint not answering the method has none, as the router answers 405
      if (operation) operations.set(method, { module: file!.resolveModule(route), operation });
    }

    for (const method of methodless?.declared ?? []) {
      if (!operations.has(method)) {
        operations.set(method, { module: methodless!.module, operation: method });
      }
    }
  }

  const takenNodes = new Set(
    [...firstHandlers].flatMap(([route, handlers]) =>
      handlers.has("") ? routeNodeKeys(route) : [],
    ),
  );

  for (const { route, specifier } of records) {
    // As nitro resolves it, which refuses a record that does not resolve
    const file = isAbsolute(specifier)
      ? specifier
      : resolveModulePath(specifier, {
          from: pathToFileURL(`${rootDir}/`),
          extensions: MODULE_EXTENSIONS,
        });

    const { resolveModule, extraction, getUnreadReason } = readEndpointFile(file, {
      route,
      record: true,
    });

    const serve = (path: string, method: string, operation: ServedOperation) => {
      if (routeNodeKeys(path).some((key) => takenNodes.has(key))) return;
      const operations = served.get(path) ?? new Map<string, ServedOperation>();
      served.set(path, operations);
      if (!operations.has(method)) operations.set(method, operation);
    };

    for (const { path, method } of extraction.operations) {
      serve(path, method, { module: resolveModule(path), operation: method });
    }

    // An unread endpoint of the record still serves its path, under ALL since its methods are unknown
    for (const { path, record } of extraction.unread) {
      if (!record) serve(path, "ALL", { unread: getUnreadReason(path) });
    }
  }

  const generatedRoutes = new Map<string, GeneratedRoute>();
  for (const [route, operations] of served) {
    const path = `${TEMPLATES_DIR}/routes/${hash(route)}`;
    addScript(
      path,
      renderRouteModule([...operations].map(([method, operation]) => ({ method, ...operation }))),
    );
    const fileModules = new Set([...operations.values()].flatMap(({ module }) => module ?? []));
    generatedRoutes.set(route, {
      module: `#build/${path}`,
      globals: [...fileModules].flatMap((module) => globalsByModule.get(module) ?? []),
      unread: Object.fromEntries(
        [...operations].flatMap(([method, { unread }]) => (unread ? [[method, unread]] : [])),
      ),
    });
  }

  return {
    templates,
    routes: generatedRoutes,
    records: unreadRecords,
    refused,
    files: cachedFiles,
    scripts,
  };
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

// #endregion
