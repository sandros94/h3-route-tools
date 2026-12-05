import { existsSync } from "node:fs";

import { resolveModulePath } from "exsolve";
import type { Nitro, PrerenderRoute } from "nitro/types";
import { dirname, join } from "pathe";

import { toRecordRoute } from "./options.ts";
import type { FailOn, OpenAPIMode, ResolvedOpenAPIOptions } from "./options.ts";
import { MODULE_EXTENSIONS, resolveRegisteredRecords } from "./register.ts";
import { getServedRoutes } from "./routes.ts";
import type { DocumentBuild, InlineConfig, PrerenderedDocument } from "./runtime/document.ts";

const ROUTES_MODULE = "#route-tools/openapi-routes";
const CONFIG_MODULE = "#route-tools/openapi-config";

/**
 * Serves the OpenAPI document of the endpoints on `openapi.route` from this nitro instance, as {@link resolveDocumentTarget} decides, its handlers bundled through `noExternals` since they import the virtual modules of the build. The document lists the routes this instance serves, and the prerenderer of its build documents them too. A static build fails when `openapi.failOn` says so.
 *
 * @example
 * setupOpenAPI(nitro, resolveOptions(nitro.options.routeTools).openapi);
 */
export function setupOpenAPI(nitro: Nitro, openapi: ResolvedOpenAPIOptions): void {
  if (nitro.options.experimental.openAPI) {
    throw new TypeError(
      `routeTools.openapi and nitro's experimental.openAPI both serve an OpenAPI document: disable one of them`,
    );
  }

  const target = resolveDocumentTarget(nitro, openapi);
  const handlers = getDocumentHandlers();

  // The prerenderer routes the handlers nitro serves while prerendering. Its document lists the routes this instance serves
  if (target !== "prerender") {
    nitro.hooks.hook("prerender:init", (prerenderer) => {
      prerenderer.options.virtual[ROUTES_MODULE] = () => renderRoutesModule(nitro, { handlers });
    });
  }

  if (target === "static") {
    (nitro.options.prerender.routes ??= []).push(openapi.route);
    // The prerendered response carries the document and its diagnostics: the document is written, the diagnostics reported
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

    return;
  }

  if (nitro.options.noExternals !== true) {
    nitro.options.noExternals = [...(nitro.options.noExternals || []), dirname(handlers.jit)];
  }

  const configFiles = resolveConfigFiles(nitro);
  if (target === "jit") {
    nitro.options.virtual[ROUTES_MODULE] = () => renderRoutesModule(nitro, { handlers });
  }
  nitro.options.virtual[CONFIG_MODULE] = () => {
    const inline = resolveInlineConfig(openapi, nitro.options);
    const imports = configFiles.map(
      (file, index) => `import file${index} from ${JSON.stringify(file)};\n`,
    );
    const files = configFiles.map((_, index) => `file${index}`).join(", ");
    return `${imports.join("")}export const inline = ${JSON.stringify(inline)};\nexport const files = [${files}];\n`;
  };

  nitro.options.handlers.push({
    route: openapi.route,
    method: "GET",
    handler: handlers[target],
    lazy: true,
  });
}

/**
 * The handler files serving the document, as absolute paths of the package's `h3-route-tools/nitro/runtime/*` exports: `jit` generates it on request, `prerender` answers the prerenderer with the document and its diagnostics.
 *
 * @example
 * const exclude = Object.values(getDocumentHandlers());
 */
export function getDocumentHandlers(): { readonly jit: string; readonly prerender: string } {
  const toRuntimeFile = (name: string) =>
    resolveModulePath(`h3-route-tools/nitro/runtime/${name}`, { from: import.meta.url });
  return { jit: toRuntimeFile("jit"), prerender: toRuntimeFile("prerender") };
}

/**
 * How this nitro instance serves the document: `jit` registers the generating handler, `static` prerenders the file during the build, and `prerender` is the prerenderer of such a build. Throws when `mode` is `build` and nitro runs without a build.
 *
 * @internal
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
    throw new TypeError(
      "routeTools.openapi.mode is `build`, which prerenders the document during `nitro build`, but nitro runs the sources without a build: use `nitro build`, or the mode `auto` or `jit`",
    );
  }

  return isUnbuilt ? "jit" : "static";
}

/**
 * The OpenAPI config files, highest priority first: each `openapi.config` that exists in the scan dirs, in their order (the server dir first, the root dir without scan dirs).
 *
 * @internal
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
 * @internal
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
 * @internal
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

/** The routes module of the document: a loader of each route `nitro` serves and of each record it registers. */
function renderRoutesModule(
  nitro: Nitro,
  { handlers }: { handlers: ReturnType<typeof getDocumentHandlers> },
): string {
  const base = nitro.options.baseURL.replace(/\/+$/, "");
  const served = getServedRoutes(nitro, { exclude: Object.values(handlers) });
  const loaders = [
    ...served.map(({ route, method, handler }) =>
      renderLoader(route, method, `import(${JSON.stringify(handler)})`, { base }),
    ),
    ...resolveRegisteredRecords(nitro).map((record) =>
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

// #endregion
