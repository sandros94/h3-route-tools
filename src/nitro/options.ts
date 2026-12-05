import type { DiagnosticConfig, DiagnosticSeverity } from "h3-route-tools/openapi";
import { addRoute, createRouter } from "rou3";

import type { OpenAPIDocumentPatch } from "./config.ts";

const SEVERITIES: readonly NonNullable<DiagnosticConfig[keyof DiagnosticConfig]>[] = [
  "error",
  "warning",
  "info",
  "off",
];

const FAIL_ON_VALUES = ["error", "warn", "never"] as const;
/**
 * Which diagnostics fail a `nitro build` that writes a static document. `error` fails on error diagnostics, `warn` on warnings too, and `never` on none. Handlers that fail to load count as errors.
 *
 * @example
 * const failOn: FailOn = "warn";
 */
export type FailOn = (typeof FAIL_ON_VALUES)[number];

const MODES = ["auto", "build", "jit"] as const;
/**
 * Where the OpenAPI document is generated outside `nitro dev`, which always generates it on request:
 *
 * - `build`: prerenders a static file during `nitro build`.
 * - `jit`: ships the generator and builds the document on the first request, `nitro serve` included.
 * - `auto`: `build` for `nitro build`, and `jit` for `nitro serve`, which runs the sources without a build.
 *
 * @example
 * const mode: OpenAPIMode = "jit";
 */
export type OpenAPIMode = (typeof MODES)[number];

/**
 * The OpenAPI options of the `routeTools` config key.
 *
 * @example
 * const openapi: RouteToolsOpenAPIOptions = {
 *   document: { info: { title: "Tracker", version: "1.0.0" } },
 *   diagnostics: { "undocumented-route": "warning" },
 *   failOn: "warn",
 * };
 */
export interface RouteToolsOpenAPIOptions {
  /** The route serving the document. Defaults to `/_openapi.json`. */
  route?: string;
  /** Defaults to `auto`. */
  mode?: OpenAPIMode;
  /**
   * The JSON base document the generated paths are added to. It is partial like the `document` of a config file, which merges over it. An `info.title` or `info.version` that no source sets comes from nitro's own OpenAPI document.
   */
  document?: OpenAPIDocumentPatch;
  /**
   * The severity of each diagnostic code, `off` to drop it. The `diagnostics` of a config file override it code by code.
   */
  diagnostics?: DiagnosticConfig;
  /** Defaults to `error`. */
  failOn?: FailOn;
}

/**
 * A `defineEndpoints` record served under a route prefix, as `routeTools.register` lists it.
 *
 * @example
 * const entry: RegisterEntry = { route: "/api", handler: "./server/lib/api.ts" };
 */
export interface RegisterEntry {
  /** The route prefix the record's paths are served under, such as `/api`. */
  route: string;
  /**
   * The module whose default export is the record: a path relative to the root dir (starting with `./` or `../`), an absolute path, or a package specifier, after nitro's `alias`.
   */
  handler: string;
}

/**
 * The options of the `routeTools` config key.
 *
 * @example
 * export default defineConfig({
 *   modules: ["h3-route-tools/nitro"],
 *   routeTools: { openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } } },
 * });
 */
export interface RouteToolsOptions {
  /** Serves an OpenAPI document of the endpoints. Defaults to `false`. */
  openapi?: false | RouteToolsOpenAPIOptions;
  /**
   * Serves each `defineEndpoints` record under its route, every path of the record mounted under the prefix. Its endpoints receive the params of their full path.
   *
   * File routes under the prefix still answer their own methods. A record path another route takes is a type error in the generated checks. The records are typed and documented with the file routes.
   */
  register?: RegisterEntry[];
}

/**
 * The `routeTools` options with every default applied.
 *
 * @example
 * const options: ResolvedOptions = {
 *   openapi: false,
 *   register: [{ route: "/api", handler: "./server/lib/api.ts" }],
 * };
 */
export interface ResolvedOptions {
  readonly openapi: ResolvedOpenAPIOptions | false;
  readonly register: readonly RegisterEntry[];
}

/**
 * The OpenAPI options with every default applied.
 *
 * @example
 * const openapi: ResolvedOpenAPIOptions = {
 *   route: "/_openapi.json",
 *   mode: "auto",
 *   document: {},
 *   diagnostics: {},
 *   failOn: "error",
 * };
 */
export interface ResolvedOpenAPIOptions {
  readonly route: string;
  readonly mode: OpenAPIMode;
  readonly document: OpenAPIDocumentPatch;
  readonly diagnostics: DiagnosticConfig;
  readonly failOn: FailOn;
}

/**
 * Applies the defaults to the `routeTools` options, refusing unknown values with a `TypeError`. A `null` option is an unset one, as nitro and Nuxt merge their options.
 *
 * @internal
 * @example
 * const options = resolveOptions({ openapi: { mode: "jit" } });
 */
export function resolveOptions(options: RouteToolsOptions = {}): ResolvedOptions {
  const openapi = options.openapi ?? false;
  const register = options.register ?? [];

  let resolvedOpenAPI: ResolvedOpenAPIOptions | false = false;
  if (openapi !== false) {
    const route = openapi.route ?? "/_openapi.json";
    if (!route.startsWith("/")) refuse({ at: "openapi.route", reason: `'${route}' is not a path` });
    const mode = requireOneOf(openapi.mode ?? "auto", { allowed: MODES, at: "openapi.mode" });

    const diagnostics = openapi.diagnostics ?? {};

    if (typeof diagnostics !== "object" || Array.isArray(diagnostics)) {
      refuse({
        at: "openapi.diagnostics",
        reason: `'${String(diagnostics)}' is not a map of diagnostic codes to severities`,
      });
    }

    const severities: Record<string, DiagnosticSeverity | "off"> = {};
    for (const [code, severity] of Object.entries(diagnostics)) {
      if (severity === undefined || severity === null) continue;
      severities[code] = requireOneOf(String(severity), {
        allowed: SEVERITIES,
        at: `openapi.diagnostics[${JSON.stringify(code)}]`,
      });
    }

    resolvedOpenAPI = {
      route,
      mode,
      document: openapi.document ?? {},
      diagnostics: severities,
      failOn: requireOneOf(openapi.failOn ?? "error", {
        allowed: FAIL_ON_VALUES,
        at: "openapi.failOn",
      }),
    };
  }

  const indexByPrefix = new Map<string, number>();
  const records = register.map(({ route, handler }: Partial<RegisterEntry>, index) => {
    const at = `register[${index}]`;

    if (typeof route !== "string" || route === "") {
      refuse({
        at: `${at}.route`,
        reason: "is required, the route prefix the record is served under",
      });
    }

    if (!route.startsWith("/")) refuse({ at: `${at}.route`, reason: `'${route}' is not a path` });

    if (typeof handler !== "string" || handler === "") {
      refuse({
        at: `${at}.handler`,
        reason: "is required, the module whose default export is the defineEndpoints record",
      });
    }

    const prefix = route.replace(/\/+$/, "") || "/";
    const firstIndex = indexByPrefix.get(prefix);

    if (firstIndex !== undefined) {
      refuse({
        at: `${at}.route`,
        reason: `'${route}' is the route of register[${firstIndex}] too`,
      });
    }

    indexByPrefix.set(prefix, index);

    // The route nitro serves the record on, refused when rou3 refuses it
    const recordRoute = toRecordRoute({ route: prefix });
    try {
      addRoute(createRouter(), "", recordRoute, undefined);
    } catch (error) {
      refuse({
        at: `${at}.route`,
        reason: `'${route}' cannot prefix the route '${recordRoute}' the record is served on: ${(error as Error).message}`,
      });
    }

    return { route: prefix, handler };
  });

  return { openapi: resolvedOpenAPI, register: records };
}

// #region internal

function requireOneOf<T extends string>(
  value: string,
  { allowed, at }: { allowed: readonly T[]; at: string },
): T {
  if ((allowed as readonly string[]).includes(value)) return value as T;
  refuse({ at, reason: `'${value}' is not one of ${allowed.join(", ")}` });
}

/**
 * The nitro route serving a record: every path under its prefix.
 *
 * @example
 * toRecordRoute({ route: "/api" }); // "/api/**"
 */
export function toRecordRoute({ route }: Pick<RegisterEntry, "route">): string {
  return `${route === "/" ? "" : route}/**`;
}

function refuse({ at, reason }: { at: string; reason: string }): never {
  throw new TypeError(`routeTools.${at}: ${reason}`);
}

// #endregion
