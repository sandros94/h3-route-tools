import { resolveOptions } from "h3-route-tools/nitro";
import type {
  OpenAPIMode,
  ResolvedOptions,
  RouteToolsOpenAPIOptions,
  RouteToolsOptions,
} from "h3-route-tools/nitro";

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

const APP_IMPORTS = [
  "$endpointFetch",
  "useRequestEndpointFetch",
  "useEndpointFetch",
  "endpointClient",
] as const;
const SERVER_IMPORTS = ["defineEndpoint", "defineEndpoints", "getEndpointInput"] as const;
const AUTO_IMPORTS: readonly AutoImportName[] = [...APP_IMPORTS, ...SERVER_IMPORTS];

/**
 * A name the module auto-imports in the app.
 *
 * @example
 * const name: AppImportName = "useEndpointFetch";
 */
export type AppImportName = (typeof APP_IMPORTS)[number];

/**
 * A name the module auto-imports in the server.
 *
 * @example
 * const name: ServerImportName = "defineEndpoint";
 */
export type ServerImportName = (typeof SERVER_IMPORTS)[number];

/**
 * A name the module auto-imports: an endpoint client of the app or an endpoint helper of the
 * server.
 *
 * @example
 * const names: AutoImportName[] = ["$endpointFetch", "defineEndpoint"];
 */
export type AutoImportName = AppImportName | ServerImportName;

/**
 * The options of the `routeTools` config key.
 *
 * @example
 * export default defineNuxtConfig({
 *   modules: ["h3-route-tools/nuxt"],
 *   routeTools: { openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } } },
 * });
 */
export interface ModuleOptions extends Omit<RouteToolsOptions, "openapi" | "types"> {
  /** Serves an OpenAPI document of the endpoints. Defaults to `false`. */
  openapi?: false | NuxtOpenAPIOptions;
  types?: RouteToolsOptions["types"] & {
    /**
     * Types Nuxt's `$fetch` and `useFetch` from the endpoint definitions: each method of a file
     * without a method suffix on its own, the routes of the `register` records, and the query and
     * body as the endpoint accepts them. `nuxt dev` refreshes these types after a route file
     * changes, Nuxt's own route types only when Nuxt regenerates them. Defaults to `false`.
     */
    nuxtFetch?: boolean;
  };
  /**
   * The names to auto-import, `true` for all of them and `false` for none. The app names left out
   * stay importable from `h3-route-tools/nuxt/runtime`, `useEndpointFetch` aside, and the server
   * names from `h3-route-tools`. Defaults to `true`.
   */
  autoImports?: boolean | AutoImportName[];
  experimental?: {
    /**
     * Types the auto-imported `useEndpointFetch` by the endpoint client instead of Nuxt: a route
     * pattern requires its `routerParams` and refuses unknown ones, `QUERY` is accepted, and
     * `error.value.data` is typed by the route's non-2xx responses. A variant built with
     * `createUseFetch` and `endpointClient` keeps Nuxt's typing. Defaults to `false`.
     */
    strictEndpointFetch?: boolean;
  };
}

/**
 * The `routeTools` options with every default applied.
 *
 * @example
 * const { openapi, types } = resolveModuleOptions(nuxt.options.routeTools);
 */
export interface ResolvedModuleOptions extends Omit<ResolvedOptions, "types"> {
  readonly types: ResolvedOptions["types"] & { readonly nuxtFetch: boolean };
  readonly autoImports: {
    readonly app: readonly AppImportName[];
    readonly server: readonly ServerImportName[];
  };
  readonly experimental: { readonly strictEndpointFetch: boolean };
}

const MODES: readonly NuxtOpenAPIMode[] = ["build", "jit"];

/**
 * Applies the defaults to the `routeTools` options, refusing unknown values with a `TypeError`.
 *
 * @example
 * const options = resolveModuleOptions({ openapi: { mode: "jit" }, types: { nuxtFetch: true } });
 */
export function resolveModuleOptions(options: ModuleOptions = {}): ResolvedModuleOptions {
  const {
    openapi = false,
    types: { nuxtFetch = false, ...types } = {},
    autoImports = true,
    experimental: { strictEndpointFetch = false } = {},
    ...rest
  } = options;
  const mode = openapi ? (openapi.mode ?? "build") : "build";
  if (!MODES.includes(mode)) {
    throw new TypeError(`routeTools.openapi.mode: '${mode}' is not one of ${MODES.join(", ")}`);
  }
  if (typeof nuxtFetch !== "boolean") {
    throw new TypeError(`routeTools.types.nuxtFetch: '${String(nuxtFetch)}' is not a boolean`);
  }
  if (typeof strictEndpointFetch !== "boolean") {
    throw new TypeError(
      `routeTools.experimental.strictEndpointFetch: '${String(strictEndpointFetch)}' is not a boolean`,
    );
  }
  const imports = resolveAutoImports(autoImports);
  if (strictEndpointFetch && !imports.app.includes("useEndpointFetch")) {
    throw new TypeError(
      "routeTools.experimental.strictEndpointFetch: types the auto-imported useEndpointFetch, which routeTools.autoImports leaves out",
    );
  }
  const resolved = resolveOptions({ ...rest, types, openapi: openapi && { ...openapi, mode } });
  return {
    ...resolved,
    types: { ...resolved.types, nuxtFetch },
    autoImports: imports,
    experimental: { strictEndpointFetch },
  };
}

function resolveAutoImports(autoImports: unknown): ResolvedModuleOptions["autoImports"] {
  if (typeof autoImports !== "boolean" && !Array.isArray(autoImports)) {
    throw new TypeError(
      `routeTools.autoImports: '${String(autoImports)}' is neither a boolean nor a list of names`,
    );
  }
  const names: readonly unknown[] = autoImports === true ? AUTO_IMPORTS : autoImports || [];
  names.forEach((name, i) => {
    if (!(AUTO_IMPORTS as readonly unknown[]).includes(name)) {
      throw new TypeError(
        `routeTools.autoImports[${i}]: '${String(name)}' is not one of ${AUTO_IMPORTS.join(", ")}`,
      );
    }
  });
  return {
    app: APP_IMPORTS.filter((name) => names.includes(name)),
    server: SERVER_IMPORTS.filter((name) => names.includes(name)),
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
