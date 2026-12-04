import { addTypeTemplate } from "@nuxt/kit";
import type { Nuxt, ServerRouteHandler } from "@nuxt/schema";
import { moduleType, renderRouteFiles } from "h3-route-tools/nitro";
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";
import { renderHeader } from "h3-route-tools/nitro/internal";
import { normalize } from "pathe";

const SERVER_ROUTES_TEMPLATE = "route-tools/server-routes.d.ts";
const REQUEST_TYPES_MODULE = "h3-route-tools/nuxt";

/**
 * Types Nuxt's `$fetch` and `useFetch` by the endpoint definitions through a `ServerRoutes` augmentation of the paths of the files without a method suffix and of the routes of the `routeTools.register` records the files leave, each module imported relative to `from`. Returns the templates of its own to regenerate after a rescan.
 *
 * @example
 * const templates = setupNuxtFetch(nuxt, { routes: () => typedRoutes(useNitro()), records: () => registeredRecords(useNitro()), from });
 */
export function setupNuxtFetch(
  nuxt: Nuxt,
  {
    routes,
    records,
    from,
  }: { routes: () => ServedRoute[]; records: () => RegisteredRecord[]; from: string },
): string[] {
  addTypeTemplate(
    {
      filename: SERVER_ROUTES_TEMPLATE,
      dependsOn: [],
      getContents: () => {
        const files = renderRouteFiles(routes(), { from }).replace(/\n/g, "\n  ");
        const registered = records().map(
          ({ route, specifier }) =>
            `RegisteredRoutes<${JSON.stringify(route)}, ${moduleType(specifier, { from })}>`,
        );
        const typeNames = [
          "PreciseServerRoutes",
          ...(registered.length > 0 ? ["RegisteredRoutes"] : []),
        ];
        const typeArguments = [files, ...(registered.length > 0 ? [registered.join(" & ")] : [])];

        return `${renderHeader(REQUEST_TYPES_MODULE)}
import type { ${typeNames.join(", ")} } from "h3-route-tools/nuxt";

declare module "@nuxt/schema" {
  interface ServerRoutes extends PreciseServerRoutes<${typeArguments.join(", ")}> {}
}
`;
      },
    },
    { nuxt: true },
  );

  return [SERVER_ROUTES_TEMPLATE];
}

/**
 * Edits Nuxt's `server:routes` list, which Nuxt types its `$fetch` and `useFetch` from: it reads the handler files through the extractors of `h3-route-tools/nuxt`, takes out the handlers of this module, listed by `own`, and takes out the files without a method suffix, which the augmentation of {@link setupNuxtFetch} types instead.
 *
 * @example
 * setupServerRoutes(nuxt, { routes: () => typedRoutes(useNitro()), own: () => moduleHandlers(useNitro()) });
 */
export function setupServerRoutes(
  nuxt: Nuxt,
  { routes, own }: { routes: () => ServedRoute[]; own: () => string[] },
): void {
  nuxt.hook("ready", () => {
    nuxt.hook("server:routes", (entries, context) => {
      context.requestTypes = {
        module: REQUEST_TYPES_MODULE,
        body: "RequestBodyOf",
        query: "RequestQueryOf",
        headers: "RequestHeadersOf",
        response: "ResponseBodyOf",
      };

      const methodless = new Set(
        routes()
          .filter(({ method }) => method === "")
          .map(({ handler }) => handler),
      );
      entries.splice(
        0,
        entries.length,
        ...withoutHandlers(entries, { own: new Set(own().map(normalize)), methodless }),
      );
    });
  });
}

// #region internal

/**
 * The entries of Nuxt's `server:routes` list it can type: the handlers in `own` left out, and the files without a method suffix in `methodless` too, by their path with forward slashes.
 *
 * @internal
 * @example
 * const kept = withoutHandlers(entries, { own: new Set([documentHandler]), methodless: new Set([itemHandler]) });
 */
export function withoutHandlers<Entry extends ServerRouteHandler>(
  entries: readonly Entry[],
  { own, methodless }: { own: ReadonlySet<string>; methodless: ReadonlySet<string> },
): Entry[] {
  return entries.filter(({ method, middleware, handler }) => {
    const path = normalize(handler);
    if (own.has(path)) return false;

    return middleware || method || !methodless.has(path);
  });
}

// #endregion
