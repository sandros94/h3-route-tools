import { getEndpointDefinition } from "h3-route-tools";
import type { OpenAPIConfig, OpenAPIDocumentPatch } from "h3-route-tools/nitro";
import {
  DIAGNOSTIC_SEVERITY,
  formatDiagnostics,
  generateOpenAPIDocument,
  getRouteEntries,
  mergeObject,
} from "h3-route-tools/openapi";
import type {
  Diagnostic,
  DiagnosticConfig,
  OpenAPIBaseDocument,
  OpenAPIGeneratorConfig,
  OpenAPIObject,
  OpenAPIRouteEntry,
} from "h3-route-tools/openapi";
import type { H3Core } from "nitro/h3";
import { compareRoutes, routeToRegExp } from "rou3";

/**
 * A route nitro serves and the import of its handler module. `base` is nitro's base URL without its trailing slash for a route file, which an h3 app the module exports reads in the request path. `record` is the prefix of the `routeTools.register` record the route serves.
 *
 * @example
 * const loader: RouteLoader = { route: "/notes", method: "GET", base: "/base", load: () => import("./notes.get.ts") };
 */
export interface RouteLoader {
  readonly route: string;
  readonly method: string;
  readonly base?: string;
  readonly record?: string;
  readonly load: () => Promise<{ readonly default?: unknown }>;
}

/**
 * An operation of a `routeTools.register` record that another nitro route serves first: the record path, the method (`""` for an endpoint answering every method), the prefix of the record and the nitro route serving it.
 *
 * @example
 * const shadowed: ShadowedOperation = { route: "/api/projects", method: "GET", record: "/api", by: { route: "/api/:id", method: "GET" } };
 */
export interface ShadowedOperation {
  readonly route: string;
  readonly method: string;
  readonly record: string;
  readonly by: { readonly route: string; readonly method: string };
}

/**
 * The JSON-safe generator options of the nitro config.
 *
 * @example
 * const inline: InlineConfig = { document: { info: { title: "Notes", version: "1.0.0" } }, diagnostics: {} };
 */
export interface InlineConfig {
  readonly document: OpenAPIDocumentPatch;
  readonly diagnostics: DiagnosticConfig;
}

/**
 * A handler module that failed to import.
 *
 * @example
 * const failure: LoadFailure = { route: "/notes", method: "GET", message: "DATABASE_URL is not set" };
 */
export interface LoadFailure {
  readonly route: string;
  readonly method: string;
  readonly message: string;
}

/**
 * A generated document with its diagnostics and the handlers that failed to load.
 *
 * @example
 * const { document, diagnostics, failures }: DocumentBuild = await buildDocument(entries, { config, failures: [] });
 */
export interface DocumentBuild {
  readonly document: OpenAPIObject;
  readonly diagnostics: readonly Diagnostic[];
  readonly failures: readonly LoadFailure[];
}

/**
 * What the prerender handler answers the prerenderer with: a build and its {@link formatReport}.
 *
 * @example
 * const { document, report }: PrerenderedDocument = JSON.parse(route.contents);
 */
export interface PrerenderedDocument extends DocumentBuild {
  readonly report: string | undefined;
}

/**
 * The base document every merged document starts from: the info of nitro's own OpenAPI document.
 *
 * @example
 * const { title, version } = DEFAULT_DOCUMENT.info;
 */
export const DEFAULT_DOCUMENT: OpenAPIBaseDocument = {
  info: { title: "Nitro Server Routes", version: "1.0.0" },
};

/**
 * Merges the config files over the inline options, each file over the ones after it, as `files` lists them highest priority first:
 *
 * - `document` through `mergeObject`, then over {@link DEFAULT_DOCUMENT} for what no source sets
 * - `diagnostics` key by key
 * - `jsonSchema` and `libraryOptions` vendor by vendor
 * - `hooks` replaced as a whole
 *
 * @example
 * const config = resolveConfig(inline, { files: [appConfig, layerConfig] });
 */
export function resolveConfig(
  inline: InlineConfig,
  { files }: { files: readonly OpenAPIConfig[] },
): OpenAPIGeneratorConfig {
  const { document, ...generatorConfig } = files.reduceRight<OpenAPIConfig>(
    (merged, file) => ({
      ...merged,
      ...file,
      document: file.document ? mergeObject(merged.document ?? {}, file.document) : merged.document,
      diagnostics: { ...merged.diagnostics, ...file.diagnostics },
      jsonSchema: mergeByVendor(merged.jsonSchema, file.jsonSchema),
      libraryOptions: mergeByVendor(merged.libraryOptions, file.libraryOptions),
    }),
    { document: inline.document, diagnostics: inline.diagnostics },
  );
  const definedEntries = Object.entries(generatorConfig).filter(([, value]) => value !== undefined);

  return {
    ...Object.fromEntries(definedEntries),
    document: mergeObject(DEFAULT_DOCUMENT, document ?? {}),
  };
}

/**
 * Imports every handler module and returns its route entries. A module that fails to import is reported instead.
 *
 * A module exporting an h3 app, as a sub-app does, contributes the app routes the nitro route reaches. Each is listed for the methods both register, with the `base` left out of its path, as the document's `servers` entry holds it.
 *
 * The operations of a record that another nitro route serves first are left out and listed as `shadowed`. That is a route under the record's prefix that matches every path of a record path for a method it is registered for, as rou3 matches them. On the record's own catch-all node, a route takes the paths where it outranks the record, as rou3 ranks the routes of one node.
 *
 * @example
 * const { entries, failures, shadowed } = await loadEntries(routes);
 */
export async function loadEntries(routes: readonly RouteLoader[]): Promise<{
  entries: OpenAPIRouteEntry[];
  failures: LoadFailure[];
  shadowed: ShadowedOperation[];
}> {
  // The GET routes nitro also serves HEAD by, as its router copies them for HEAD: the first GET route of each pattern no HEAD route has.
  const headPatterns = new Set(
    routes.filter(({ method }) => method.toUpperCase() === "HEAD").map(({ route }) => route),
  );
  const headRoutes = new Set<RouteLoader>();
  for (const route of routes) {
    if (route.method.toUpperCase() !== "GET" || headPatterns.has(route.route)) continue;
    headPatterns.add(route.route);
    headRoutes.add(route);
  }

  const failures: LoadFailure[] = [];
  const shadowed: ShadowedOperation[] = [];
  const loaded = await Promise.all(
    routes.map(async (loader) => {
      const { route, method, base = "", record, load } = loader;
      try {
        const handler = (await load()).default;
        if (!isApp(handler)) return [{ route, method, handler }];

        const entries = getSubAppEntries(handler, { route, method, base });
        if (record === undefined) return entries;
        const shadowing = getShadowingRoutes(loader, routes);

        return entries.flatMap((entry) =>
          dropShadowedMethods(entry, { record, shadowing, headRoutes, shadowed }),
        );
      } catch (error) {
        failures.push({
          route,
          method,
          message: error instanceof Error ? error.message : String(error),
        });

        return [];
      }
    }),
  );

  return { entries: loaded.flat(), failures, shadowed };
}

/**
 * Generates the document of the entries, the `shadowed` record operations reported as `record-shadowed`.
 *
 * @example
 * const build = await buildDocument(entries, { config, failures, shadowed });
 */
export async function buildDocument(
  entries: readonly OpenAPIRouteEntry[],
  {
    config,
    failures,
    shadowed = [],
  }: {
    config: OpenAPIGeneratorConfig;
    failures: readonly LoadFailure[];
    shadowed?: readonly ShadowedOperation[];
  },
): Promise<DocumentBuild> {
  const { document, diagnostics } = await generateOpenAPIDocument(entries, config);

  const severity =
    config.diagnostics?.["record-shadowed"] ?? DIAGNOSTIC_SEVERITY["record-shadowed"];
  const shadowDiagnostics: Diagnostic[] =
    severity === "off"
      ? []
      : shadowed.map(({ route, method, record, by }) => ({
          code: "record-shadowed",
          severity,
          route,
          ...(method && { method }),
          message: `${method || "*"} ${route} of the record under ${record} is never served: nitro serves it by ${by.method || "*"} ${by.route}`,
        }));

  return { document, diagnostics: [...diagnostics, ...shadowDiagnostics], failures };
}

/**
 * The failures and the warning and error diagnostics of a build, one per line, or `undefined` when there are none.
 *
 * @example
 * const report = formatReport(build);
 * if (report) console.warn(report);
 */
export function formatReport({
  diagnostics,
  failures,
}: Pick<DocumentBuild, "diagnostics" | "failures">): string | undefined {
  const reported = diagnostics.filter(({ severity }) => severity !== "info");

  const lines = [
    ...failures.map(
      ({ route, method, message }) => `error load-failed ${method || "*"} ${route}: ${message}`,
    ),
    ...(reported.length > 0 ? [formatDiagnostics(reported)] : []),
  ];

  return lines.length > 0 ? lines.join("\n") : undefined;
}

// #region internal

function mergeByVendor<T extends object>(
  later: T | undefined,
  earlier: T | undefined,
): T | undefined {
  return later && earlier ? { ...later, ...earlier } : (earlier ?? later);
}

function isApp(handler: unknown): handler is H3Core {
  if (typeof handler !== "object" || handler === null) return false;
  const app = handler as Partial<H3Core>;

  return (
    typeof app.handler === "function" &&
    Array.isArray(app["~routes"]) &&
    (handler.constructor as { "~h3"?: unknown } | undefined)?.["~h3"] === true
  );
}

function getSubAppEntries(
  app: H3Core,
  { route, method, base }: { route: string; method: string; base: string },
): OpenAPIRouteEntry[] {
  const outer = routeToRegExp(route);

  return getRouteEntries(app).flatMap((entry) => {
    const inner = (entry.method ?? "").toUpperCase();
    if (method && inner && inner !== method) return [];
    const path =
      entry.route === base
        ? "/"
        : entry.route.startsWith(`${base}/`)
          ? entry.route.slice(base.length)
          : undefined;
    if (path === undefined || !outer.test(path)) return [];

    return [{ ...entry, route: path, method: inner || method }];
  });
}

/**
 * The nitro routes rou3 serves before the route of a record for the paths under its prefix: each route whose paths the record's route matches, off the catch-all the record's route lands on, or on it and outranking the record's bare `**` there. A bare `**` for every method ties with it, nitro serving the one registered first, and is left out.
 */
function getShadowingRoutes(loader: RouteLoader, routes: readonly RouteLoader[]): RouteLoader[] {
  const wildcard = loader.route.replace(/\*\*$/, "**:_");

  return routes.filter((other) => {
    if (other === loader) return false;
    const relation = compareRoutes(other.route, loader.route);
    if (relation !== "subset" && relation !== "equal") return false;
    if (!["equal", "superset"].includes(compareRoutes(other.route, wildcard))) {
      return relation === "subset";
    }

    return !(other.route.endsWith("/**") && other.method === "");
  });
}

function dropShadowedMethods(
  entry: OpenAPIRouteEntry,
  {
    record,
    shadowing,
    headRoutes,
    shadowed,
  }: {
    record: string;
    shadowing: readonly RouteLoader[];
    headRoutes: ReadonlySet<RouteLoader>;
    shadowed: ShadowedOperation[];
  },
): OpenAPIRouteEntry[] {
  const takers = shadowing.filter(
    (other) => compareRoutes(other.route, entry.route) === "superset",
  );
  if (takers.length === 0) return [entry];

  const methods = entry.method
    ? [entry.method.toUpperCase()]
    : (getEndpointDefinition(entry.handler)?.method ?? [""]);
  const kept = methods.filter((method) => {
    const taker = takers.find((other) => isServing(other, { method, headRoutes }));
    if (!taker) return true;
    shadowed.push({
      route: entry.route,
      method,
      record,
      by: { route: taker.route, method: taker.method },
    });

    return false;
  });
  if (kept.length === methods.length) return [entry];

  return kept.map((method) => ({ ...entry, method }));
}

function isServing(
  loader: RouteLoader,
  { method, headRoutes }: { method: string; headRoutes: ReadonlySet<RouteLoader> },
): boolean {
  const registered = loader.method.toUpperCase();

  return (
    registered === "" || registered === method || (method === "HEAD" && headRoutes.has(loader))
  );
}

// #endregion
