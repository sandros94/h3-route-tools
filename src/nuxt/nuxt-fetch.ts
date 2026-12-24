import { writeFileSync } from "node:fs";

import { addTypeTemplate, isNuxtMajorVersion } from "@nuxt/kit";
import type { Nuxt, ServerRouteHandler } from "@nuxt/schema";
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";
import { renderHeader, renderModuleType, renderRouteFiles } from "h3-route-tools/nitro/internal";
import { join, normalize } from "pathe";
import { parseSync } from "rolldown/utils";

const SERVER_ROUTES_TEMPLATE = "route-tools/server-routes.d.ts";
const REQUEST_TYPES_MODULE = "h3-route-tools/nuxt";

/**
 * Types Nuxt's `$fetch` and `useFetch` by the endpoint definitions through a `ServerRoutes` augmentation of the paths of the files without a method suffix and of the routes of the `routeTools.register` records the files leave, each module imported relative to `from`. Returns the templates of its own to regenerate after a rescan.
 *
 * @example
 * const templates = setupNuxtFetch(nuxt, { routes: () => getTypedRoutes(useNitro()), records: () => resolveRegisteredRecords(useNitro()), from });
 */
export function setupNuxtFetch(
  nuxt: Nuxt,
  {
    routes,
    records,
    from,
  }: { routes: () => ServedRoute[]; records: () => RegisteredRecord[]; from: string },
): string[] {
  const nuxt5 = isNuxtMajorVersion(5, nuxt);
  const requestTypes = nuxt5
    ? "@nuxt/nitro-server/request-types"
    : "@nuxt/nitro-v3-server/request-types";
  if (nuxt5) setupRouteBranches(nuxt, from);

  addTypeTemplate(
    {
      filename: SERVER_ROUTES_TEMPLATE,
      dependsOn: [],
      getContents: () => {
        const files = renderRouteFiles(routes(), { from }).replace(/\n/g, "\n  ");
        const registered = records().map(
          ({ route, specifier }) =>
            `RegisteredRoutes<${JSON.stringify(route)}, ${renderModuleType(specifier, { from })}>`,
        );
        const typeNames = [
          "PreciseServerRoutes",
          ...(registered.length > 0 ? ["RegisteredRoutes"] : []),
        ];
        const typeArguments = [files, ...(registered.length > 0 ? [registered.join(" & ")] : [])];
        return `${renderHeader(REQUEST_TYPES_MODULE)}
import type { ${typeNames.join(", ")} } from "h3-route-tools/nuxt";
import type * as Builder from ${JSON.stringify(requestTypes)};
${nuxt5 ? 'import type {} from "./branches";\n' : ""}
declare module "h3-route-tools/nuxt" {
  interface NuxtHandlerTypes {
    body: Builder.RequestBodyOf<this["handler"]>;
    query: Builder.RequestQueryOf<this["handler"]>;
    headers: Builder.RequestHeadersOf<this["handler"]>;
    response: Builder.ResponseBodyOf<this["handler"]>;
  }
}

export type Routes = PreciseServerRoutes<${typeArguments.join(", ")}>;

declare module "@nuxt/schema" {
  interface ServerRoutes extends Routes {}
}
`;
      },
    },
    { nuxt: true, nitro: true },
  );
  return [SERVER_ROUTES_TEMPLATE];
}

/**
 * Edits Nuxt's `server:routes` list, which Nuxt types its `$fetch` and `useFetch` from: it reads the handler files through the extractors of `h3-route-tools/nuxt`, takes out the handlers of this module, listed by `own`, and takes out the files without a method suffix, which the augmentation of {@link setupNuxtFetch} types instead.
 *
 * @example
 * setupServerRoutes(nuxt, { routes: () => getTypedRoutes(useNitro()), own: () => getModuleHandlers(useNitro()) });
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

// Nuxt 4 intersects the two trees. Nuxt 5 extends both, which requires an explicit
// property for every shared root. Read the actual roots after Nuxt emits them,
// including pages and routes supplied by other modules, without reimplementing its router.
function setupRouteBranches(nuxt: Nuxt, from: string) {
  const path = join(from, "branches.d.ts");
  let previous: string | undefined;

  nuxt.hook("app:templatesGenerated", (_app, changed) => {
    const template = changed.find(({ filename }) => filename === "server-routes.d.ts");
    if (!template) return;

    const source = nuxt.vfs[template.dst];
    if (source === undefined) throw new TypeError(`Expected Nuxt to generate ${template.dst}`);
    const contents = renderRouteBranches(source);
    if (contents === previous) return;
    writeFileSync(path, contents);
    previous = contents;
  });
}

/** @internal The roots Nuxt 5 declares on its generated route tree, intersected with our routes. */
export function renderRouteBranches(source: string): string {
  const { program, errors } = parseSync("server-routes.d.ts", source);
  const tree = program.body
    .map((node) => (node.type === "ExportNamedDeclaration" ? node.declaration : undefined))
    .find(
      (node) => node?.type === "TSInterfaceDeclaration" && node.id.name === "GeneratedServerRoutes",
    );
  if (errors.length || tree?.type !== "TSInterfaceDeclaration") {
    throw new TypeError("Expected GeneratedServerRoutes in Nuxt's server-routes.d.ts");
  }

  const branches = tree.body.body.map((property) => {
    if (property.type === "TSPropertySignature") {
      const { key } = property;
      if (key.type === "Literal" && typeof key.value === "string") {
        const name = JSON.stringify(key.value);
        return `    ${name}: Combined[${name}];`;
      }
      if (
        property.computed &&
        key.type === "Identifier" &&
        ["DynamicParam", "Endpoint", "WildcardParam"].includes(key.name)
      ) {
        return `    [${key.name}]: Combined[typeof ${key.name}];`;
      }
    }
    throw new TypeError("Unexpected GeneratedServerRoutes property in Nuxt's server-routes.d.ts");
  });

  return `${renderHeader(REQUEST_TYPES_MODULE)}
import type { DynamicParam, Endpoint, WildcardParam } from "#app/types";
import type { GeneratedServerRoutes } from "#build/server-routes";
import type { Routes } from "./server-routes";

type Combined = GeneratedServerRoutes & Routes;

declare module "@nuxt/schema" {
  interface ServerRoutes {
${branches.join("\n")}
  }
}
`;
}

/**
 * The entries of Nuxt's `server:routes` list it can type: the handlers in `own` left out, and the files without a method suffix in `methodless` too, by their path with forward slashes.
 *
 * @internal
 * @example
 * const kept = withoutHandlers(entries, { own: new Set([documentHandler]), methodless: new Set([itemHandler]) });
 */
export function withoutHandlers<TEntry extends ServerRouteHandler>(
  entries: readonly TEntry[],
  { own, methodless }: { own: ReadonlySet<string>; methodless: ReadonlySet<string> },
): TEntry[] {
  return entries.filter(({ method, middleware, handler }) => {
    const path = normalize(handler);
    if (own.has(path)) return false;
    return middleware || method || !methodless.has(path);
  });
}

// #endregion
