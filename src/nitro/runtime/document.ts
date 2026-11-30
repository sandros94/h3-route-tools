import type { H3Core } from "nitro/h3";
import {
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
import { routeToRegExp } from "h3-route-tools/rou3";

import type { OpenAPIConfig, OpenAPIDocumentPatch } from "h3-route-tools/nitro";

/**
 * A route nitro serves and the import of its handler module. `base` is nitro's base URL without
 * its trailing slash for a route file, which an h3 app the module exports reads in the request
 * path.
 *
 * @example
 * const loader: RouteLoader = { route: "/notes", method: "GET", base: "/base", load: () => import("./notes.get.ts") };
 */
export interface RouteLoader {
  readonly route: string;
  readonly method: string;
  readonly base?: string;
  readonly load: () => Promise<{ readonly default?: unknown }>;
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
 * The base document every merged document starts from: the info of nitro's own OpenAPI document.
 *
 * @example
 * const { title, version } = DEFAULT_DOCUMENT.info;
 */
export const DEFAULT_DOCUMENT: OpenAPIBaseDocument = {
  info: { title: "Nitro Server Routes", version: "1.0.0" },
};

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
 * Merges the config files over the inline options, each file over the ones after it (`files` is
 * highest priority first): `document` through `mergeObject`, then over {@link DEFAULT_DOCUMENT}
 * for what no source sets, `diagnostics` key by key, `jsonSchema` and `libraryOptions` vendor by
 * vendor, and `hooks` replaced as a whole.
 *
 * @example
 * const config = resolveConfig(inline, { files: [appConfig, layerConfig] });
 */
export function resolveConfig(
  inline: InlineConfig,
  { files }: { files: readonly OpenAPIConfig[] },
): OpenAPIGeneratorConfig {
  const { document, ...merged } = files.reduceRight<OpenAPIConfig>(
    (merged, file) => ({
      ...merged,
      ...file,
      document: file.document ? mergeObject(merged.document ?? {}, file.document) : merged.document,
      diagnostics: { ...merged.diagnostics, ...file.diagnostics },
      jsonSchema: byVendor(merged.jsonSchema, file.jsonSchema),
      libraryOptions: byVendor(merged.libraryOptions, file.libraryOptions),
    }),
    { document: inline.document, diagnostics: inline.diagnostics },
  );
  const set = Object.entries(merged).filter(([, value]) => value !== undefined);
  return { ...Object.fromEntries(set), document: mergeObject(DEFAULT_DOCUMENT, document ?? {}) };
}

function byVendor<T extends object>(later: T | undefined, earlier: T | undefined): T | undefined {
  return later && earlier ? { ...later, ...earlier } : (earlier ?? later);
}

/**
 * Imports every handler module and returns its route entries. A module exporting an h3 app, as a
 * sub-app does, contributes the app routes the nitro route reaches, each for the methods both
 * register, under a `base` the routes under it with `base` left out, as the document's `servers`
 * entry holds it. A module that fails to import is reported instead.
 *
 * @example
 * const { entries, failures } = await loadEntries(routes);
 */
export async function loadEntries(
  routes: readonly RouteLoader[],
): Promise<{ entries: OpenAPIRouteEntry[]; failures: LoadFailure[] }> {
  const failures: LoadFailure[] = [];
  const loaded = await Promise.all(
    routes.map(async ({ route, method, base = "", load }) => {
      try {
        const handler = (await load()).default;
        return isApp(handler)
          ? subAppEntries(handler, { route, method, base })
          : [{ route, method, handler }];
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
  return { entries: loaded.flat(), failures };
}

/**
 * Generates the document of the entries.
 *
 * @example
 * const build = await buildDocument(entries, { config, failures });
 */
export async function buildDocument(
  entries: readonly OpenAPIRouteEntry[],
  { config, failures }: { config: OpenAPIGeneratorConfig; failures: readonly LoadFailure[] },
): Promise<DocumentBuild> {
  const { document, diagnostics } = await generateOpenAPIDocument(entries, config);
  return { document, diagnostics, failures };
}

/**
 * The failures and the warning and error diagnostics of a build, one per line, or `undefined`
 * when there are none.
 *
 * @example
 * const report = formatReport(build);
 * if (report) console.warn(report);
 */
export function formatReport({
  diagnostics,
  failures,
}: Pick<DocumentBuild, "diagnostics" | "failures">): string | undefined {
  const lines = [
    ...failures.map(
      ({ route, method, message }) => `error load-failed ${method || "*"} ${route}: ${message}`,
    ),
    ...(diagnostics.some(({ severity }) => severity !== "info")
      ? [formatDiagnostics(diagnostics.filter(({ severity }) => severity !== "info"))]
      : []),
  ];
  return lines.length > 0 ? lines.join("\n") : undefined;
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

function subAppEntries(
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
