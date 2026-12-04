import type { Nitro, NitroModule } from "nitro/types";

import { getDocumentHandlers, setupOpenAPI } from "./openapi.ts";
import { resolveOptions } from "./options.ts";
import type { RouteToolsOptions } from "./options.ts";
import { registeredRecords, setupRegister } from "./register.ts";
import { getServedRoutes } from "./routes.ts";
import type { ServedRoute } from "./routes.ts";
import { writeTypes } from "./typegen.ts";

export { defineOpenAPIConfig } from "./config.ts";
export { resolveOptions } from "./options.ts";
export { registeredRecords } from "./register.ts";
export { moduleType, renderChecks, renderDeclarations, renderRouteFiles } from "./typegen.ts";

export type { OpenAPIConfig, OpenAPIDocumentPatch } from "./config.ts";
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
  FileMethods,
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
    serve(nitro);
    if (nitro.options.preset === "nitro-prerender") return;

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
 * The serving part of the nitro module. It serves the `defineEndpoints` records of `routeTools.register` under their routes and, with `routeTools.openapi`, the OpenAPI document. It writes no route types, for a host framework that generates them itself, as the Nuxt module does.
 *
 * @internal
 * @example
 * nuxt.options.nitro.modules = [...(nuxt.options.nitro.modules ?? []), routeToolsServer];
 */
export const routeToolsServer: NitroModule = { name: "route-tools", setup: serve };

/**
 * The handlers this module serves: the OpenAPI document handlers and the virtual modules of the registered records.
 *
 * @example
 * const own = new Set(moduleHandlers(nitro));
 */
export function moduleHandlers(nitro: Nitro): string[] {
  return [
    ...Object.values(getDocumentHandlers()),
    ...registeredRecords(nitro).map(({ module }) => module),
  ];
}

/**
 * The routes nitro serves that the generated types cover, the handlers of this module left out.
 *
 * @example
 * const source = renderDeclarations(typedRoutes(nitro), { from });
 */
export function typedRoutes(nitro: Nitro): ServedRoute[] {
  return getServedRoutes(nitro, { exclude: moduleHandlers(nitro) });
}

/**
 * Writes the generated types of the routes nitro serves and the records it registers to `types/` in nitro's build dir. Resolves to the files it changed.
 *
 * @example
 * const nitro = await createNitro({ rootDir, dev: false });
 * await writeRouteTypes(nitro);
 * await nitro.close();
 */
export async function writeRouteTypes(nitro: Nitro): Promise<string[]> {
  return writeTypes(typedRoutes(nitro), {
    buildDir: nitro.options.buildDir,
    records: registeredRecords(nitro),
  });
}

// #region internal

function serve(nitro: Nitro): void {
  const { openapi } = resolveOptions(nitro.options.routeTools);

  setupRegister(nitro, registeredRecords(nitro));
  if (openapi) setupOpenAPI(nitro, openapi);
}

// #endregion
