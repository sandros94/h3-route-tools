import type { NitroModule } from "nitro/types";

import { resolveOptions as resolveOptionsInternal } from "./options.ts";
import type { RouteToolsOptions } from "./options.ts";
import { resolveRegisteredRecords } from "./register.ts";
import { routeToolsServer as routeToolsServerInternal } from "./server.ts";
import {
  getModuleHandlers,
  getTypedRoutes,
  renderChecks as renderChecksInternal,
  renderDeclarations as renderDeclarationsInternal,
  renderModuleType,
  renderRouteFiles as renderRouteFilesInternal,
  writeRouteTypes as writeRouteTypesInternal,
} from "./typegen.ts";
import type { FileMethods as FileMethodsInternal } from "./types.ts";

export { defineOpenAPIConfig } from "./config.ts";

export type { OpenAPIConfig, OpenAPIDocumentPatch } from "./config.ts";
export type {
  FailOn,
  OpenAPIMode,
  RegisterEntry,
  ResolvedOpenAPIOptions,
  ResolvedOptions,
  RouteToolsOpenAPIOptions,
  RouteToolsOptions,
} from "./options.ts";
export type { RegisteredRecord } from "./register.ts";
export type { ServedRoute } from "./routes.ts";
export type {
  EndpointOf,
  HandlerOf,
  MethodIssues,
  NitroRoutes,
  ParamsIssues,
  RecordIssues,
  RegisteredRoutes,
  RouteFiles,
  ShadowIssues,
  UnshadowedRoutes,
} from "./types.ts";

declare module "nitro/types" {
  interface NitroOptions {
    routeTools?: RouteToolsOptions;
  }
}

/**
 * The nitro module of h3-route-tools, configured by the `routeTools` config key. It serves the `defineEndpoints` records of `routeTools.register` under their routes, writes the route types after every scan nitro reports through a build hook, and serves an OpenAPI document with `routeTools.openapi`.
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
    routeToolsServerInternal.setup(nitro);
    if (nitro.options.preset === "nitro-prerender") return;

    const write = async () => {
      const changed = await writeRouteTypesInternal(nitro);
      if (changed.length > 0) nitro.logger.debug(`[route-tools] wrote ${changed.join(", ")}`);
    };

    nitro.hooks.hook("build:before", write);
    nitro.hooks.hook("compiled", write);
  },
};

export default routeTools;

/** @deprecated Internal: import it from `h3-route-tools/nitro/internal`. */
export const resolveOptions: typeof resolveOptionsInternal = resolveOptionsInternal;

/** @deprecated Internal: import `resolveRegisteredRecords` from `h3-route-tools/nitro/internal`. */
export const registeredRecords: typeof resolveRegisteredRecords = resolveRegisteredRecords;

/** @deprecated Internal: import `renderModuleType` from `h3-route-tools/nitro/internal`. */
export const moduleType: typeof renderModuleType = renderModuleType;

/** @deprecated Internal: import it from `h3-route-tools/nitro/internal`. */
export const renderChecks: typeof renderChecksInternal = renderChecksInternal;

/** @deprecated Internal: import it from `h3-route-tools/nitro/internal`. */
export const renderDeclarations: typeof renderDeclarationsInternal = renderDeclarationsInternal;

/** @deprecated Internal: import it from `h3-route-tools/nitro/internal`. */
export const renderRouteFiles: typeof renderRouteFilesInternal = renderRouteFilesInternal;

/** @deprecated Internal: import `getModuleHandlers` from `h3-route-tools/nitro/internal`. */
export const moduleHandlers: typeof getModuleHandlers = getModuleHandlers;

/** @deprecated Internal: import `getTypedRoutes` from `h3-route-tools/nitro/internal`. */
export const typedRoutes: typeof getTypedRoutes = getTypedRoutes;

/** @deprecated Internal: import it from `h3-route-tools/nitro/internal`. */
export const writeRouteTypes: typeof writeRouteTypesInternal = writeRouteTypesInternal;

/** @deprecated Internal: import it from `h3-route-tools/nitro/internal`. */
export const routeToolsServer: typeof routeToolsServerInternal = routeToolsServerInternal;

/** @deprecated Internal: import it from `h3-route-tools/nitro/internal`. */
export type FileMethods<TMethods> = FileMethodsInternal<TMethods>;
