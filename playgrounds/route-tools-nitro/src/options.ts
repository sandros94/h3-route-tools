import type { OpenAPIBaseDocument } from "h3-route-tools/openapi";

/**
 * Which diagnostics fail a `nitro build` that writes a static document: `error` fails on
 * error-level diagnostics, `warn` on warnings too, `never` on none. Handlers that fail to load
 * count as errors.
 *
 * @example
 * const failOn: FailOn = "warn";
 */
export type FailOn = "error" | "warn" | "never";

/**
 * Where the OpenAPI document is generated outside of `nitro dev`, which always generates it on
 * request. `build` prerenders a static file during `nitro build`. `jit` ships the generator and
 * builds the document on the first request, `nitro serve` included. `auto` is `build` for
 * `nitro build` and `jit` for `nitro serve`, which runs the sources without a build.
 *
 * @example
 * const mode: OpenAPIMode = "jit";
 */
export type OpenAPIMode = "auto" | "build" | "jit";

/**
 * The OpenAPI options of the `routeTools` config key.
 *
 * @example
 * const openapi: RouteToolsOpenAPIOptions = {
 *   document: { info: { title: "Tracker", version: "1.0.0" } },
 *   diagnostics: { failOn: "warn" },
 * };
 */
export interface RouteToolsOpenAPIOptions {
  /** The route serving the document. Defaults to `/_openapi.json`. */
  route?: string;
  /** Defaults to `auto`. */
  mode?: OpenAPIMode;
  /**
   * The JSON base document the generated paths are added to. Defaults to the info of nitro's own
   * OpenAPI document. A `document` of the config file merges over it.
   */
  document?: OpenAPIBaseDocument;
  /**
   * The config file exporting `defineOpenAPIConfig(...)`, relative to the root dir. Defaults to
   * every `openapi.config` that exists in the scan dirs, the server dir first, each merged over
   * the ones of later scan dirs.
   */
  config?: string;
  diagnostics?: {
    /** Reports plain handlers as warnings. Defaults to `false`. */
    undocumented?: boolean;
    /** Defaults to `error`. */
    failOn?: FailOn;
  };
}

/**
 * The options of the `routeTools` config key.
 *
 * @example
 * export default defineConfig({
 *   modules: [routeTools],
 *   routeTools: { openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } } },
 * });
 */
export interface RouteToolsOptions {
  /** Serves an OpenAPI document of the endpoints. Defaults to `false`. */
  openapi?: false | RouteToolsOpenAPIOptions;
  types?: {
    /**
     * Registers every endpoint route with the `EndpointRoutes` of `h3-route-tools/fetch`, so a
     * `createEndpointFetch()` without a type argument is typed by them. Defaults to `true`.
     */
    routes?: boolean;
    /**
     * Declares the fetchdts route tree of the endpoints as `FetchdtsRoutes` of
     * `route-tools-nitro/types`. Needs `fetchdts`. Defaults to `false`.
     */
    fetchdts?: boolean;
  };
  checks?: {
    /**
     * Checks each `validate.params` schema against the params of its file route at type level, in
     * a generated file that `tsc` reports errors in. Defaults to `error`.
     */
    params?: "error" | "off";
  };
}

/**
 * The `routeTools` options with every default applied.
 *
 * @example
 * const { openapi, types, checks } = resolveOptions(nitro.options.routeTools);
 */
export interface ResolvedOptions {
  readonly openapi: ResolvedOpenAPIOptions | false;
  readonly types: { readonly routes: boolean; readonly fetchdts: boolean };
  readonly checks: { readonly params: "error" | "off" };
}

/**
 * The OpenAPI options with every default applied, `config` still unresolved.
 *
 * @example
 * const { route, mode } = resolveOptions(nitro.options.routeTools).openapi || {};
 */
export interface ResolvedOpenAPIOptions {
  readonly route: string;
  readonly mode: OpenAPIMode;
  readonly document: OpenAPIBaseDocument;
  readonly config: string | undefined;
  readonly undocumented: boolean;
  readonly failOn: FailOn;
}

const DEFAULT_DOCUMENT: OpenAPIBaseDocument = {
  info: { title: "Nitro Server Routes", version: "1.0.0" },
};

const MODES: readonly OpenAPIMode[] = ["auto", "build", "jit"];
const FAIL_ON: readonly FailOn[] = ["error", "warn", "never"];
const PARAMS_CHECKS: readonly ResolvedOptions["checks"]["params"][] = ["error", "off"];

/**
 * Applies the defaults to the `routeTools` options, refusing unknown values with a `TypeError`.
 *
 * @example
 * const options = resolveOptions({ openapi: { mode: "jit" } });
 */
export function resolveOptions(options: RouteToolsOptions = {}): ResolvedOptions {
  const { openapi = false, types = {}, checks = {} } = options;
  return {
    openapi: openapi === false ? false : resolveOpenAPI(openapi),
    types: { routes: types.routes ?? true, fetchdts: types.fetchdts ?? false },
    checks: { params: oneOf(checks.params ?? "error", { of: PARAMS_CHECKS, at: "checks.params" }) },
  };
}

function resolveOpenAPI(openapi: RouteToolsOpenAPIOptions): ResolvedOpenAPIOptions {
  const route = openapi.route ?? "/_openapi.json";
  if (!route.startsWith("/")) refuse({ at: "openapi.route", reason: `'${route}' is not a path` });
  return {
    route,
    mode: oneOf(openapi.mode ?? "auto", { of: MODES, at: "openapi.mode" }),
    document: openapi.document ?? DEFAULT_DOCUMENT,
    config: openapi.config,
    undocumented: openapi.diagnostics?.undocumented ?? false,
    failOn: oneOf(openapi.diagnostics?.failOn ?? "error", {
      of: FAIL_ON,
      at: "openapi.diagnostics.failOn",
    }),
  };
}

function oneOf<T extends string>(value: string, { of, at }: { of: readonly T[]; at: string }): T {
  if ((of as readonly string[]).includes(value)) return value as T;
  refuse({ at, reason: `'${value}' is not one of ${of.join(", ")}` });
}

function refuse({ at, reason }: { at: string; reason: string }): never {
  throw new TypeError(`routeTools.${at}: ${reason}`);
}
