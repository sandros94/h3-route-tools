import type {
  OpenAPIMode,
  ResolvedOptions,
  RouteToolsOpenAPIOptions,
  RouteToolsOptions,
} from "h3-route-tools/nitro";
import { resolveOptions } from "h3-route-tools/nitro/internal";

const APP_IMPORT_NAMES = [
  "$endpointFetch",
  "useRequestEndpointFetch",
  "useEndpointFetch",
  "endpointClient",
  "EndpointErrors",
  "getEndpointSchemas",
  "useEndpointSchemas",
] as const;
/**
 * A name the module auto-imports in the app.
 *
 * @example
 * const name: AppImportName = "useEndpointFetch";
 */
export type AppImportName = (typeof APP_IMPORT_NAMES)[number];

const SERVER_IMPORT_NAMES = [
  "defineEndpoint",
  "defineEndpoints",
  "getEndpointInput",
  "getValidationFailure",
] as const;
/**
 * A name the module auto-imports in the server.
 *
 * @example
 * const name: ServerImportName = "defineEndpoint";
 */
export type ServerImportName = (typeof SERVER_IMPORT_NAMES)[number];

const AUTO_IMPORT_NAMES: readonly AutoImportName[] = [...APP_IMPORT_NAMES, ...SERVER_IMPORT_NAMES];
const OPENAPI_MODES: readonly NuxtOpenAPIMode[] = ["build", "jit"];

/**
 * Where `nuxt build` serves the OpenAPI document from. `nuxt dev` always generates it on request.
 *
 * - `build`: prerenders a static file during the build.
 * - `jit`: ships the generator and builds the document on the first request.
 *
 * @example
 * const mode: NuxtOpenAPIMode = "jit";
 */
export type NuxtOpenAPIMode = Exclude<OpenAPIMode, "auto">;

/**
 * The OpenAPI options of the `routeTools` config key, as the nitro module takes them, `mode` aside.
 *
 * @example
 * const openapi: NuxtOpenAPIOptions = { document: { info: { title: "Tracker", version: "1.0.0" } } };
 */
export interface NuxtOpenAPIOptions extends Omit<RouteToolsOpenAPIOptions, "mode"> {
  /** Defaults to `build`. */
  mode?: NuxtOpenAPIMode;
}

/**
 * A name the module auto-imports: an endpoint client of the app or an endpoint helper of the server.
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
export interface ModuleOptions extends Omit<RouteToolsOptions, "openapi"> {
  /** Serves an OpenAPI document of the endpoints. Defaults to `false`. */
  openapi?: false | NuxtOpenAPIOptions;
  /**
   * The names to auto-import, `true` for all of them and `false` for none. Defaults to `true`. The app names left out stay importable from `h3-route-tools/nuxt/runtime`, `useEndpointFetch` aside, and the server names from `h3-route-tools`.
   */
  autoImports?: boolean | AutoImportName[];
  experimental?: {
    /**
     * Makes the endpoints' input schemas available in the app through `getEndpointSchemas`, to validate forms before sending them. Defaults to `true`.
     * A schema the module cannot read is left out with a build warning naming the file and the reason.
     */
    clientSchemas?: boolean;
  };
}

/**
 * The `routeTools` options with every default applied.
 *
 * @example
 * const { openapi, autoImports } = resolveModuleOptions(nuxt.options.routeTools);
 */
export interface ResolvedModuleOptions extends ResolvedOptions {
  readonly autoImports: {
    readonly app: readonly AppImportName[];
    readonly server: readonly ServerImportName[];
  };
  readonly experimental: { readonly clientSchemas: boolean };
}

/**
 * Applies the defaults to the `routeTools` options, refusing unknown values with a `TypeError`. A `null` option is an unset one, as Nuxt merges its options.
 *
 * @example
 * const options = resolveModuleOptions({ openapi: { mode: "jit" }, autoImports: ["useEndpointFetch"] });
 */
export function resolveModuleOptions(options: ModuleOptions = {}): ResolvedModuleOptions {
  const { autoImports: autoImportsOption, experimental, ...nitroOptions } = options;
  const openapi = options.openapi ?? false;
  const autoImports = autoImportsOption ?? true;
  const { clientSchemas: clientSchemasOption, ...unknownExperimental } = experimental ?? {};
  const clientSchemas = clientSchemasOption ?? true;

  for (const key of Object.keys(unknownExperimental)) {
    throw new TypeError(`routeTools.experimental: '${key}' is not an experimental option`);
  }

  if (typeof clientSchemas !== "boolean") {
    throw new TypeError(
      `routeTools.experimental.clientSchemas: '${String(clientSchemas)}' is not a boolean`,
    );
  }

  const mode = openapi ? (openapi.mode ?? "build") : "build";

  if (!OPENAPI_MODES.includes(mode)) {
    throw new TypeError(
      `routeTools.openapi.mode: '${mode}' is not one of ${OPENAPI_MODES.join(", ")}`,
    );
  }

  if (typeof autoImports !== "boolean" && !Array.isArray(autoImports)) {
    throw new TypeError(
      `routeTools.autoImports: '${String(autoImports)}' is neither a boolean nor a list of names`,
    );
  }

  const names: readonly unknown[] = autoImports === true ? AUTO_IMPORT_NAMES : autoImports || [];
  names.forEach((name, i) => {
    if (!(AUTO_IMPORT_NAMES as readonly unknown[]).includes(name)) {
      throw new TypeError(
        `routeTools.autoImports[${i}]: '${String(name)}' is not one of ${AUTO_IMPORT_NAMES.join(", ")}`,
      );
    }
  });

  return {
    ...resolveOptions({ ...nitroOptions, openapi: openapi && { ...openapi, mode } }),
    autoImports: {
      app: APP_IMPORT_NAMES.filter((name) => names.includes(name)),
      server: SERVER_IMPORT_NAMES.filter((name) => names.includes(name)),
    },
    experimental: { clientSchemas },
  };
}

/**
 * The `routeTools` options of the nitro module the Nuxt module installs for the registered records and the OpenAPI document.
 *
 * @example
 * nuxt.options.nitro.routeTools = toNitroOptions(resolveModuleOptions(options));
 */
export function toNitroOptions({ openapi, register }: ResolvedModuleOptions): RouteToolsOptions {
  return {
    openapi: openapi && {
      route: openapi.route,
      mode: openapi.mode,
      document: openapi.document,
      diagnostics: openapi.diagnostics,
      failOn: openapi.failOn,
    },
    register: register.map(({ route, handler }) => ({ route, handler })),
  };
}
