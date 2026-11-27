import { findPackageJSON } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { Nitro, NitroModule } from "nitro/types";

import { documentHandlers, setupOpenAPI } from "./openapi.ts";
import { resolveOptions } from "./options.ts";
import type { RouteToolsOptions } from "./options.ts";
import { registeredRecords, setupRegister } from "./register.ts";
import { servedRoutes } from "./routes.ts";
import type { ServedRoute } from "./routes.ts";
import { writeTypes } from "./typegen.ts";

export { resolveOptions } from "./options.ts";
export { registeredRecords } from "./register.ts";
export { moduleType, renderChecks, renderDeclarations, renderRouteFiles } from "./typegen.ts";

export type {
  FailOn,
  OpenAPIMode,
  RegisterEntry,
  ResolvedOptions,
  RouteToolsOpenAPIOptions,
  RouteToolsOptions,
} from "./options.ts";
export type { RegisteredRecord } from "./register.ts";
export type { ServedRoute } from "./routes.ts";
export type {
  EndpointOf,
  FetchdtsRoutes,
  HandlerOf,
  NitroRoutes,
  ParamsIssues,
  RecordIssues,
  RegisteredRoutes,
  RouteFiles,
  UnshadowedRoutes,
} from "./types.ts";
export { defineOpenAPIConfig } from "./config.ts";
export type { OpenAPIConfig, OpenAPIDocumentPatch } from "./config.ts";

declare module "nitro/types" {
  interface NitroOptions {
    routeTools?: RouteToolsOptions;
  }
}

/**
 * The handlers this module serves: the OpenAPI document handlers and the virtual modules of the
 * registered records.
 *
 * @example
 * const own = new Set(moduleHandlers(nitro));
 */
export function moduleHandlers(nitro: Nitro): string[] {
  return [
    ...Object.values(documentHandlers()),
    ...registeredRecords(nitro).map(({ module }) => module),
  ];
}

/**
 * The routes nitro serves that the generated types cover, the handlers of this module left out.
 *
 * @example
 * const source = renderDeclarations(typedRoutes(nitro), { from, types });
 */
export function typedRoutes(nitro: Nitro): ServedRoute[] {
  return servedRoutes(nitro, { exclude: moduleHandlers(nitro) });
}

/**
 * Writes the generated types of the routes nitro serves and the records it registers, as the
 * `routeTools` options ask, to `types/` in nitro's build dir. Resolves to the files it changed.
 *
 * @example
 * const nitro = await createNitro({ rootDir, dev: false });
 * await writeRouteTypes(nitro);
 * await nitro.close();
 */
export async function writeRouteTypes(nitro: Nitro): Promise<string[]> {
  const options = resolveOptions(nitro.options.routeTools);
  return writeTypes(typedRoutes(nitro), {
    buildDir: nitro.options.buildDir,
    options,
    records: registeredRecords(nitro),
  });
}

/**
 * The nitro module of h3-route-tools, configured by the `routeTools` config key. It serves the
 * `defineEndpoints` records of `routeTools.register` under their routes, writes the route types
 * after every scan nitro reports through a build hook, and serves an OpenAPI document with
 * `routeTools.openapi`.
 *
 * @example
 * export default defineConfig({
 *   modules: ["h3-route-tools/nitro"],
 *   routeTools: {
 *     register: [{ route: "/api", handler: "./server/lib/api.ts" }],
 *     openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } },
 *   },
 * });
 */
const routeTools: NitroModule = {
  name: "route-tools",
  setup(nitro) {
    const options = resolveOptions(nitro.options.routeTools);
    setupRegister(nitro, registeredRecords(nitro));
    if (options.openapi) setupOpenAPI(nitro, options.openapi);
    if (nitro.options.preset === "nitro-prerender") return;
    if (options.types.fetchdts && !resolvable("fetchdts", { from: nitro.options.rootDir })) {
      throw new Error("routeTools.types.fetchdts needs the `fetchdts` package: install it");
    }
    const write = async () => {
      const changed = await writeRouteTypes(nitro);
      if (changed.length > 0) nitro.logger.debug(`[route-tools] wrote ${changed.join(", ")}`);
    };
    nitro.hooks.hook("build:before", write);
    nitro.hooks.hook("compiled", write);
  },
};

export default routeTools;

/**
 * Whether the package `name` resolves from the directory `from`.
 *
 * @example
 * if (!resolvable("fetchdts", { from: nitro.options.rootDir })) throw new Error("install fetchdts");
 */
export function resolvable(name: string, { from }: { from: string }): boolean {
  try {
    return findPackageJSON(name, pathToFileURL(join(from, "package.json"))) !== undefined;
  } catch {
    return false;
  }
}
