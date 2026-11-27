import { existsSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Nitro, PrerenderRoute } from "nitro/types";

import type { FailOn, OpenAPIMode, ResolvedOpenAPIOptions } from "./options.ts";
import { registeredRecords, registerRoute } from "./register.ts";
import type { RegisteredRecord } from "./register.ts";
import { servedRoutes } from "./routes.ts";
import type { ServedRoute } from "./routes.ts";
import type { DocumentBuild, InlineConfig, PrerenderedDocument } from "./runtime/document.ts";

const ROUTES_MODULE = "#route-tools/openapi-routes";
const CONFIG_MODULE = "#route-tools/openapi-config";
const CONFIG_EXTENSIONS = [".ts", ".mts", ".js", ".mjs"];

/**
 * The handler files serving the document, in the `runtime` dir next to this module and with its
 * extension: `jit` generates it on request, `prerender` answers the prerenderer with the document
 * and its diagnostics.
 *
 * @example
 * const exclude = Object.values(documentHandlers());
 */
export function documentHandlers(): { readonly jit: string; readonly prerender: string } {
  const extension = extname(fileURLToPath(import.meta.url));
  const handler = (name: string) =>
    fileURLToPath(new URL(`./runtime/${name}${extension}`, import.meta.url));
  return { jit: handler("jit"), prerender: handler("prerender") };
}

/**
 * How this nitro instance serves the document: `jit` registers the generating handler, `static`
 * prerenders the file during the build, and `prerender` is the prerenderer of such a build. Throws
 * when `mode` is `build` and nitro runs without a build.
 *
 * @example
 * documentTarget(nitro, { mode: "auto" }); // "static" in `nitro build`, "jit" in `nitro serve`
 */
export function documentTarget(
  nitro: Nitro,
  { mode }: { mode: OpenAPIMode },
): "jit" | "static" | "prerender" {
  if (nitro.options.preset === "nitro-prerender") return "prerender";
  if (nitro.options.dev || mode === "jit") return "jit";
  const unbuilt = nitro.options.builder === false;
  if (unbuilt && mode === "build") {
    throw new Error(
      "routeTools.openapi.mode is `build`, which prerenders the document during `nitro build`, but nitro runs the sources without a build: use `nitro build`, or the mode `auto` or `jit`",
    );
  }
  return unbuilt ? "jit" : "static";
}

/**
 * Serves the OpenAPI document of the endpoints on `openapi.route` from this nitro instance, as
 * {@link documentTarget} decides, its handlers bundled through `noExternals` since they import
 * the virtual modules of the build. A static build fails when `openapi.failOn` says so.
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
  const target = documentTarget(nitro, openapi);
  if (target === "static") {
    (nitro.options.prerender.routes ??= []).push(openapi.route);
    collectPrerendered(nitro, openapi);
    return;
  }
  const handlers = documentHandlers();
  if (nitro.options.noExternals !== true) {
    nitro.options.noExternals = [...(nitro.options.noExternals || []), dirname(handlers.jit)];
  }
  const configFiles = resolveConfigFiles(nitro, openapi);
  nitro.options.virtual[ROUTES_MODULE] = () =>
    renderLoaders(servedRoutes(nitro, { exclude: Object.values(handlers) }), {
      records: registeredRecords(nitro),
      baseURL: nitro.options.baseURL,
    });
  nitro.options.virtual[CONFIG_MODULE] = () =>
    renderConfig(inlineConfig(openapi, nitro.options), { configFiles });
  nitro.options.handlers.push({
    route: openapi.route,
    method: "GET",
    handler: handlers[target],
    lazy: true,
  });
}

/**
 * The config files of the OpenAPI options, highest priority first: `openapi.config` relative to
 * the root dir, or else each `openapi.config` that exists in the scan dirs, in their order (the
 * server dir first, the root dir without scan dirs). Throws when an explicit `openapi.config` does
 * not exist.
 *
 * @example
 * const files = resolveConfigFiles(nitro, { config: "./openapi.config.ts" });
 */
export function resolveConfigFiles(
  nitro: Nitro,
  { config }: { config: string | undefined },
): string[] {
  if (config) {
    const base = resolve(nitro.options.rootDir, config);
    const found = [base, ...CONFIG_EXTENSIONS.map((ext) => base + ext)].find((file) =>
      existsSync(file),
    );
    if (!found) {
      throw new Error(
        `routeTools.openapi.config: ${config} does not exist in ${nitro.options.rootDir}`,
      );
    }
    return [found];
  }
  const dirs = nitro.options.scanDirs.length > 0 ? nitro.options.scanDirs : [nitro.options.rootDir];
  return dirs.flatMap((dir) => {
    const base = join(dir, "openapi.config");
    const found = CONFIG_EXTENSIONS.map((ext) => base + ext).find((file) => existsSync(file));
    return found ? [found] : [];
  });
}

/**
 * Whether a build fails under `failOn`: load failures and error diagnostics fail `error` and
 * `warn`, warnings fail `warn`.
 *
 * @example
 * if (fails(build, { failOn: "error" })) throw new Error("OpenAPI document has errors");
 */
export function fails(
  { diagnostics, failures }: Pick<DocumentBuild, "diagnostics" | "failures">,
  { failOn }: { failOn: FailOn },
): boolean {
  if (failOn === "never") return false;
  const levels = failOn === "warn" ? ["error", "warning"] : ["error"];
  return failures.length > 0 || diagnostics.some(({ severity }) => levels.includes(severity));
}

function collectPrerendered(nitro: Nitro, openapi: ResolvedOpenAPIOptions): void {
  let build: PrerenderedDocument | undefined;
  nitro.hooks.hook("prerender:generate", (route: PrerenderRoute) => {
    if (route.route !== openapi.route || route.error || route.contents === undefined) return;
    build = JSON.parse(route.contents) as PrerenderedDocument;
    route.contents = JSON.stringify(build.document);
  });
  nitro.hooks.hook("prerender:done", ({ failedRoutes }) => {
    const failed = failedRoutes.find(({ route }) => route === openapi.route);
    if (failed) {
      throw new Error(
        `[route-tools] prerendering ${openapi.route} failed: ${failed.error?.message}`,
      );
    }
    if (!build) throw new Error(`[route-tools] ${openapi.route} was not prerendered`);
    if (build.report) nitro.logger.warn(`[route-tools] ${openapi.route}:\n${build.report}`);
    if (fails(build, openapi)) {
      throw new Error(
        `[route-tools] the OpenAPI document ${openapi.route} has ${openapi.failOn === "warn" ? "warnings or errors" : "errors"} (routeTools.openapi.diagnostics.failOn: ${openapi.failOn})`,
      );
    }
  });
}

function renderLoaders(
  routes: readonly ServedRoute[],
  { records, baseURL }: { records: readonly RegisteredRecord[]; baseURL: string },
): string {
  const base = baseURL.replace(/\/+$/, "");
  const loader = (route: string, method: string, load: string, { base }: { base: string }) =>
    `  { route: ${JSON.stringify(route)}, method: ${JSON.stringify(method)}, base: ${JSON.stringify(base)}, load: () => ${load} },`;
  const loaders = [
    ...routes.map(({ route, method, handler }) =>
      loader(route, method, `import(${JSON.stringify(handler)})`, { base }),
    ),
    ...records.map((record) =>
      loader(
        registerRoute(record),
        "",
        `import(${JSON.stringify(record.module)}).then(({ app }) => ({ default: app }))`,
        { base: "" },
      ),
    ),
  ];
  return `export default [\n${loaders.join("\n")}\n];\n`;
}

/**
 * The generator options of the nitro config: the document served from nitro's `baseURL`, as
 * nitro's own OpenAPI document is, through a `servers` entry unless the document sets its own.
 *
 * @example
 * inlineConfig(openapi, { baseURL: "/base/" }).document.servers; // [{ url: "/base" }]
 */
export function inlineConfig(
  { document, undocumented }: Pick<ResolvedOpenAPIOptions, "document" | "undocumented">,
  { baseURL }: { baseURL: string },
): InlineConfig {
  const base = baseURL.replace(/\/+$/, "");
  return {
    document: base === "" ? document : { servers: [{ url: base }], ...document },
    diagnostics: undocumented ? { "undocumented-route": "warning" } : {},
  };
}

function renderConfig(
  inline: InlineConfig,
  { configFiles }: { configFiles: readonly string[] },
): string {
  const imports = configFiles.map((file, i) => `import file${i} from ${JSON.stringify(file)};\n`);
  const files = configFiles.map((_, i) => `file${i}`).join(", ");
  return `${imports.join("")}export const inline = ${JSON.stringify(inline)};\nexport const files = [${files}];\n`;
}
