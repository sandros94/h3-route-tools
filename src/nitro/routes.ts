import type { HTTPMethod } from "nitro/h3";
import type { RoutePath } from "h3-route-tools";
import type { Nitro, NitroEventHandler } from "nitro/types";

/**
 * A route nitro serves from a handler file: its path in rou3 syntax, the registered method
 * (uppercase, `""` for every method) and the absolute path of the handler file.
 *
 * @example
 * const route: ServedRoute = { route: "/notes/:id", method: "GET", handler: "/app/server/routes/notes/[id].get.ts" };
 */
export interface ServedRoute {
  readonly route: RoutePath;
  readonly method: HTTPMethod | "";
  readonly handler: string;
}

/**
 * The routes nitro serves for its environment, in the order it registers them, as its synced
 * route table holds them after a scan. Nitro internals under `/_nitro`, the renderer, handlers
 * served only while prerendering and the handler files listed in `exclude` are left out.
 *
 * @example
 * const routes = servedRoutes(nitro, { exclude: [documentHandler] });
 */
export function servedRoutes(
  nitro: Nitro,
  { exclude = [] }: { exclude?: readonly string[] } = {},
): ServedRoute[] {
  const renderer = nitro.options.renderer?.handler;
  const excluded = new Set([...exclude, ...(renderer ? [renderer] : [])].map(normalizePath));
  return nitro.routing.routes.routes.flatMap(({ route, method, data }) =>
    (Array.isArray(data) ? data : [data]).flatMap((entry): ServedRoute[] => {
      const handler = normalizePath(entry.handler);
      if (route.startsWith("/_nitro") || excluded.has(handler)) return [];
      if (handler in nitro.options.virtual || prerenderOnly(entry)) return [];
      return [{ route: toRoutePath(route), method: toMethod(method), handler }];
    }),
  );
}

/**
 * The rou3 path of a nitro route, with `[...name]` written as h3's catch-all `**:name`. Nitro
 * writes it as `:name(.*)`, which also matches the bare prefix (`/files` for
 * `/files/[...path]`), while `**:name` does not.
 *
 * @example
 * toRoutePath("/files/:path(.*)"); // "/files/**:path"
 */
export function toRoutePath(route: string): RoutePath {
  const path = route.replace(/:(\w+)\(\.\*\)/g, "**:$1");
  return (path.startsWith("/") ? path : `/${path}`) as RoutePath;
}

function toMethod(method: string | undefined): HTTPMethod | "" {
  return (method ?? "").toUpperCase() as HTTPMethod | "";
}

function prerenderOnly({ env }: NitroEventHandler): boolean {
  const envs = (Array.isArray(env) ? env : [env]).filter(Boolean);
  return envs.length > 0 && envs.every((name) => name === "prerender");
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}
