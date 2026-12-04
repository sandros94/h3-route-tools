import { existsSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Nitro, PrerenderRoute } from "nitro/types";

import type { FailOn, OpenAPIMode, ResolvedOpenAPIOptions } from "./options.ts";
import { MODULE_EXTENSIONS, registeredRecords, toRecordRoute } from "./register.ts";
import type { RegisteredRecord } from "./register.ts";
import { getServedRoutes } from "./routes.ts";
import type { ServedRoute } from "./routes.ts";
import type { DocumentBuild, InlineConfig, PrerenderedDocument } from "./runtime/document.ts";

const ROUTES_MODULE = "#route-tools/openapi-routes";
const CONFIG_MODULE = "#route-tools/openapi-config";

/**
 * Serves the OpenAPI document of the endpoints on `openapi.route` from this nitro instance, as {@link resolveDocumentTarget} decides, its handlers bundled through `noExternals` since they import the virtual modules of the build. A static build fails when `openapi.failOn` says so.
 *
 * @example
 * setupOpenAPI(nitro, resolveOptions(nitro.options.routeTools).openapi);
 */
export function setupOpenAPI(nitro: Nitro, openapi: ResolvedOpenAPIOptions): void {
  if (nitro.options.experimental.openAPI) {
    throw new Error(
      `routeTools.openapi and nitro's experimental.openAPI both serve an OpenAPI document: disable one of them`,
    );
  }

  const target = resolveDocumentTarget(nitro, openapi);
  if (target === "static") {
    (nitro.options.prerender.routes ??= []).push(openapi.route);
    hookPrerender(nitro, openapi);

    return;
  }

  const handlers = getDocumentHandlers();
  if (nitro.options.noExternals !== true) {
    nitro.options.noExternals = [...(nitro.options.noExternals || []), dirname(handlers.jit)];
  }

  const configFiles = resolveConfigFiles(nitro);
  nitro.options.virtual[ROUTES_MODULE] = () =>
    renderLoaders(getServedRoutes(nitro, { exclude: Object.values(handlers) }), {
      records: registeredRecords(nitro),
      baseURL: nitro.options.baseURL,
    });
  nitro.options.virtual[CONFIG_MODULE] = () =>
    renderConfig(resolveInlineConfig(openapi, nitro.options), { configFiles });

  nitro.options.handlers.push({
    route: openapi.route,
    method: "GET",
    handler: handlers[target],
    lazy: true,
  });
}

/**
 * The handler files serving the document, in the `runtime` dir next to this module and with its extension: `jit` generates it on request, `prerender` answers the prerenderer with the document and its diagnostics.
 *
 * @example
 * const exclude = Object.values(getDocumentHandlers());
 */
export function getDocumentHandlers(): { readonly jit: string; readonly prerender: string } {
  const extension = extname(fileURLToPath(import.meta.url));
  const toRuntimeFile = (name: string) =>
    fileURLToPath(new URL(`./runtime/${name}${extension}`, import.meta.url));

  return { jit: toRuntimeFile("jit"), prerender: toRuntimeFile("prerender") };
}

/**
 * How this nitro instance serves the document: `jit` registers the generating handler, `static` prerenders the file during the build, and `prerender` is the prerenderer of such a build. Throws when `mode` is `build` and nitro runs without a build.
 *
 * @example
 * resolveDocumentTarget(nitro, { mode: "auto" }); // "static" in `nitro build`, "jit" in `nitro serve`
 */
export function resolveDocumentTarget(
  nitro: Nitro,
  { mode }: { mode: OpenAPIMode },
): "jit" | "static" | "prerender" {
  if (nitro.options.preset === "nitro-prerender") return "prerender";
  if (nitro.options.dev || mode === "jit") return "jit";

  const isUnbuilt = nitro.options.builder === false;
  if (isUnbuilt && mode === "build") {
    throw new Error(
      "routeTools.openapi.mode is `build`, which prerenders the document during `nitro build`, but nitro runs the sources without a build: use `nitro build`, or the mode `auto` or `jit`",
    );
  }

  return isUnbuilt ? "jit" : "static";
}

/**
 * The OpenAPI config files, highest priority first: each `openapi.config` that exists in the scan dirs, in their order (the server dir first, the root dir without scan dirs).
 *
 * @example
 * const files = resolveConfigFiles(nitro);
 */
export function resolveConfigFiles(nitro: Nitro): string[] {
  const dirs = nitro.options.scanDirs.length > 0 ? nitro.options.scanDirs : [nitro.options.rootDir];

  return dirs.flatMap((dir) => {
    const stem = join(dir, "openapi.config");
    const file = MODULE_EXTENSIONS.map((extension) => stem + extension).find((candidate) =>
      existsSync(candidate),
    );

    return file ? [file] : [];
  });
}

/**
 * Whether a build fails under `failOn`: load failures and error diagnostics fail `error` and `warn`, warnings fail `warn`.
 *
 * @example
 * if (shouldFail(build, { failOn: "error" })) throw new Error("OpenAPI document has errors");
 */
export function shouldFail(
  { diagnostics, failures }: Pick<DocumentBuild, "diagnostics" | "failures">,
  { failOn }: { failOn: FailOn },
): boolean {
  if (failOn === "never") return false;
  const failingSeverities = failOn === "warn" ? ["error", "warning"] : ["error"];

  return (
    failures.length > 0 || diagnostics.some(({ severity }) => failingSeverities.includes(severity))
  );
}

/**
 * The generator options of the nitro config: the document served from nitro's `baseURL`, as nitro's own OpenAPI document is, through a `servers` entry unless the document sets its own.
 *
 * @example
 * resolveInlineConfig(openapi, { baseURL: "/base/" }).document.servers; // [{ url: "/base" }]
 */
export function resolveInlineConfig(
  { document, diagnostics }: Pick<ResolvedOpenAPIOptions, "document" | "diagnostics">,
  { baseURL }: { baseURL: string },
): InlineConfig {
  const base = baseURL.replace(/\/+$/, "");

  return {
    document: base === "" ? document : { servers: [{ url: base }], ...document },
    diagnostics,
  };
}

// #region internal

function hookPrerender(nitro: Nitro, openapi: ResolvedOpenAPIOptions): void {
  let prerendered: PrerenderedDocument | undefined;
  nitro.hooks.hook("prerender:generate", (route: PrerenderRoute) => {
    if (route.route !== openapi.route || route.error || route.contents === undefined) return;
    prerendered = JSON.parse(route.contents) as PrerenderedDocument;
    route.contents = JSON.stringify(prerendered.document);
  });

  nitro.hooks.hook("prerender:done", ({ failedRoutes }) => {
    const failed = failedRoutes.find(({ route }) => route === openapi.route);
    if (failed) {
      throw new Error(
        `[route-tools] prerendering ${openapi.route} failed: ${failed.error?.message}`,
      );
    }
    if (!prerendered) throw new Error(`[route-tools] ${openapi.route} was not prerendered`);

    if (prerendered.report) {
      nitro.logger.warn(`[route-tools] ${openapi.route}:\n${prerendered.report}`);
    }

    if (shouldFail(prerendered, openapi)) {
      const problems = openapi.failOn === "warn" ? "warnings or errors" : "errors";
      throw new Error(
        `[route-tools] the OpenAPI document ${openapi.route} has ${problems} (routeTools.openapi.failOn: ${openapi.failOn})`,
      );
    }
  });
}

function renderLoaders(
  routes: readonly ServedRoute[],
  { records, baseURL }: { records: readonly RegisteredRecord[]; baseURL: string },
): string {
  const base = baseURL.replace(/\/+$/, "");

  const loaders = [
    ...routes.map(({ route, method, handler }) =>
      renderLoader(route, method, `import(${JSON.stringify(handler)})`, { base }),
    ),
    ...records.map((record) =>
      renderLoader(
        toRecordRoute(record),
        "",
        `import(${JSON.stringify(record.module)}).then(({ app }) => ({ default: app }))`,
        { base: "", record: record.route },
      ),
    ),
  ];

  return `export default [\n${loaders.join("\n")}\n];\n`;
}

function renderLoader(
  route: string,
  method: string,
  load: string,
  { base, record }: { base: string; record?: string },
): string {
  const recordField = record === undefined ? "" : `record: ${JSON.stringify(record)}, `;

  return `  { route: ${JSON.stringify(route)}, method: ${JSON.stringify(method)}, base: ${JSON.stringify(base)}, ${recordField}load: () => ${load} },`;
}

function renderConfig(
  inline: InlineConfig,
  { configFiles }: { configFiles: readonly string[] },
): string {
  const imports = configFiles.map(
    (file, index) => `import file${index} from ${JSON.stringify(file)};\n`,
  );
  const files = configFiles.map((_, index) => `file${index}`).join(", ");

  return `${imports.join("")}export const inline = ${JSON.stringify(inline)};\nexport const files = [${files}];\n`;
}

// #endregion
