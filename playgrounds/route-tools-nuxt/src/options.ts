import { resolveOptions } from "route-tools-nitro";
import type {
  OpenAPIMode,
  ResolvedOptions,
  RouteToolsOpenAPIOptions,
  RouteToolsOptions,
} from "route-tools-nitro";

/**
 * Where `nuxt build` serves the OpenAPI document from, `nuxt dev` always generating it on
 * request: `build` prerenders a static file during the build, `jit` ships the generator and
 * builds the document on the first request.
 *
 * @example
 * const mode: NuxtOpenAPIMode = "jit";
 */
export type NuxtOpenAPIMode = Exclude<OpenAPIMode, "auto">;

/**
 * The OpenAPI options of the `routeTools` config key, as the nitro module takes them except for
 * `mode`.
 *
 * @example
 * const openapi: NuxtOpenAPIOptions = { document: { info: { title: "Tracker", version: "1.0.0" } } };
 */
export interface NuxtOpenAPIOptions extends Omit<RouteToolsOpenAPIOptions, "mode"> {
  /** Defaults to `build`. */
  mode?: NuxtOpenAPIMode;
}

/**
 * The options of the `routeTools` config key.
 *
 * @example
 * export default defineNuxtConfig({
 *   modules: ["route-tools-nuxt"],
 *   routeTools: { openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } } },
 * });
 */
export interface ModuleOptions extends Omit<RouteToolsOptions, "openapi"> {
  /** Serves an OpenAPI document of the endpoints. Defaults to `false`. */
  openapi?: false | NuxtOpenAPIOptions;
  fetch?: {
    /**
     * Types Nuxt's `$fetch` and `useFetch` from the endpoint definitions: each method of a file
     * without a method suffix on its own, and the query and body as the endpoint accepts them.
     * Defaults to `false`.
     */
    precise?: boolean;
  };
}

/**
 * The `routeTools` options with every default applied.
 *
 * @example
 * const { openapi, types, fetch } = resolveModuleOptions(nuxt.options.routeTools);
 */
export interface ResolvedModuleOptions extends ResolvedOptions {
  readonly fetch: { readonly precise: boolean };
}

const MODES: readonly NuxtOpenAPIMode[] = ["build", "jit"];

/**
 * Applies the defaults to the `routeTools` options, refusing unknown values with a `TypeError`.
 *
 * @example
 * const options = resolveModuleOptions({ openapi: { mode: "jit" }, fetch: { precise: true } });
 */
export function resolveModuleOptions(options: ModuleOptions = {}): ResolvedModuleOptions {
  const { fetch = {}, openapi = false, ...rest } = options;
  const mode = openapi ? (openapi.mode ?? "build") : "build";
  if (!MODES.includes(mode)) {
    throw new TypeError(`routeTools.openapi.mode: '${mode}' is not one of ${MODES.join(", ")}`);
  }
  if (fetch.precise !== undefined && typeof fetch.precise !== "boolean") {
    throw new TypeError(`routeTools.fetch.precise: '${String(fetch.precise)}' is not a boolean`);
  }
  return {
    ...resolveOptions({ ...rest, openapi: openapi && { ...openapi, mode } }),
    fetch: { precise: fetch.precise ?? false },
  };
}

/**
 * The `routeTools` options of the nitro module the Nuxt module installs for the registered
 * records and the OpenAPI document, its type generation left to the Nuxt module.
 *
 * @example
 * nuxt.options.nitro.routeTools = nitroOptions(resolveModuleOptions(options));
 */
export function nitroOptions({ openapi, register }: ResolvedModuleOptions): RouteToolsOptions {
  return {
    openapi: openapi && {
      route: openapi.route,
      mode: openapi.mode,
      document: openapi.document,
      config: openapi.config,
      diagnostics: { undocumented: openapi.undocumented, failOn: openapi.failOn },
    },
    types: { routes: false, fetchdts: false },
    checks: { params: "off" },
    register: register.map(({ route, handler }) => ({ route, handler })),
  };
}
