import type { RoutePath } from "h3-route-tools";
import type { HTTPMethod } from "nitro/h3";
import type { Nitro } from "nitro/types";

/**
 * A route nitro serves from a handler file: its path in rou3 syntax as nitro registers it (`[...name]` stays `:name(.*)`, which also matches the bare prefix), the registered method (uppercase, `""` for every method) and the absolute path of the handler file.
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
 * The routes nitro serves for its environment, in the order it registers them, as its synced route table holds them after a scan. Nitro internals under `/_nitro`, the renderer, handlers served only while prerendering and the handler files listed in `exclude` are left out.
 *
 * @example
 * const routes = getServedRoutes(nitro, { exclude: [documentHandler] });
 */
export function getServedRoutes(
  nitro: Nitro,
  { exclude = [] }: { exclude?: readonly string[] } = {},
): ServedRoute[] {
  const renderer = nitro.options.renderer?.handler;
  const excluded = new Set([...exclude, ...(renderer ? [renderer] : [])].map(normalizePath));

  return nitro.routing.routes.routes.flatMap(({ route, method, data }) => {
    if (route.startsWith("/_nitro")) return [];
    const path = (route.startsWith("/") ? route : `/${route}`) as RoutePath;
    const verb = (method ?? "").toUpperCase() as HTTPMethod | "";

    return (Array.isArray(data) ? data : [data]).flatMap(({ handler, env }): ServedRoute[] => {
      const file = normalizePath(handler);
      if (excluded.has(file) || file in nitro.options.virtual) return [];
      const envs = (Array.isArray(env) ? env : [env]).filter(Boolean);
      if (envs.length > 0 && envs.every((name) => name === "prerender")) return [];

      return [{ route: path, method: verb, handler: file }];
    });
  });
}

// #region internal

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}

// #endregion
