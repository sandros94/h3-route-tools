import { join } from "node:path";

import {
  addImports,
  addServerImports,
  addTemplate,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  getNitroVersion,
  tryUseNitro,
  updateTemplates,
} from "@nuxt/kit";
import type {} from "@nuxt/nitro-v3-server/augments";
import type { Nuxt } from "@nuxt/schema";
import routeToolsNitro, {
  moduleHandlers,
  registeredRecords,
  renderChecks,
  renderDeclarations,
  resolvable,
  typedRoutes,
} from "h3-route-tools/nitro";
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";

import { nitroOptions, resolveModuleOptions } from "./options.ts";
import type { AppImportName, ModuleOptions, ResolvedModuleOptions } from "./options.ts";
import { setupNuxtFetch, setupServerRoutes } from "./nuxt-fetch.ts";

export type {
  AutoImportName,
  ModuleOptions,
  NuxtOpenAPIMode,
  NuxtOpenAPIOptions,
} from "./options.ts";
export type { RegisterEntry } from "h3-route-tools/nitro";
export type {
  FetchdtsRoutes,
  MethodlessRoutes,
  NitroRoutes,
  ParamsIssues,
  PreciseServerRoutes,
  RecordIssues,
  RegisteredRoutes,
  RouteFiles,
} from "./types.ts";
export type {
  RequestBodyOf,
  RequestHeadersOf,
  RequestQueryOf,
  ResponseBodyOf,
} from "./request-types.ts";

const TYPES_MODULE = "h3-route-tools/nuxt";
const DECLARATIONS = "route-tools/routes.d.ts";
const CHECKS = "route-tools/routes.check.ts";

/**
 * The Nuxt module of h3-route-tools, configured by the `routeTools` config key. It registers the
 * endpoint routes of every layer for `createEndpointFetch()`, checks their params schemas,
 * auto-imports the endpoint clients in the app (`$endpointFetch`, `useRequestEndpointFetch`,
 * `useEndpointFetch` and the `endpointClient` add-on of `createUseFetch`) and the endpoint
 * helpers in the server, as `routeTools.autoImports` lists them, types `useEndpointFetch` by the
 * endpoint client with `routeTools.experimental.strictEndpointFetch`, serves the
 * `defineEndpoints` records of `routeTools.register` under their routes, and serves an OpenAPI
 * document with `routeTools.openapi`. A `register` handler path resolves against the app's root
 * dir as Nuxt resolves the paths of a layer's config, so a layer names its own files through its
 * `#layers/<name>` alias.
 *
 * @example
 * export default defineNuxtConfig({
 *   modules: ["h3-route-tools/nuxt"],
 *   routeTools: {
 *     register: [{ route: "/api/catalog", handler: "#layers/base/server/reviews" }],
 *     openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } },
 *   },
 * });
 *
 * @example
 * // app/composables/useLazyEndpointFetch.ts, with `routeTools.autoImports: ["$endpointFetch"]`
 * import { endpointClient } from "h3-route-tools/nuxt/runtime";
 * export const useLazyEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient] });
 */
export default defineNuxtModule<ModuleOptions>({
  meta: { name: "route-tools", configKey: "routeTools", compatibility: { nuxt: ">=4.7.0" } },
  async setup(raw, nuxt) {
    if (getNitroVersion(nuxt) !== 3) {
      throw new Error(
        "h3-route-tools/nuxt needs Nuxt on nitro v3: declare `nitro` in the dependencies of the root package.json and install `@nuxt/nitro-v3-server`",
      );
    }
    const options = resolveModuleOptions(raw);
    for (const key of ["fetchdts", "nuxtFetch"] as const) {
      if (options.types[key] && !resolvable("fetchdts")) {
        throw new Error(`routeTools.types.${key} needs the \`fetchdts\` package: install it`);
      }
    }
    const resolver = createResolver(import.meta.url);
    if (options.openapi || options.register.length > 0) {
      nuxt.options.nitro.modules = [...(nuxt.options.nitro.modules ?? []), routeToolsNitro];
      nuxt.options.nitro.routeTools = nitroOptions(options);
    }
    await setupImports(nuxt, { options, resolver });
    const from = join(nuxt.options.buildDir, "route-tools");
    const generated = new Set(setupTypes(nuxt, { options, from }));
    if (options.types.nuxtFetch) {
      for (const filename of setupNuxtFetch(nuxt, { routes, records, from })) {
        generated.add(filename);
      }
    }
    setupServerRoutes(nuxt, { nuxtFetch: options.types.nuxtFetch, routes, own });
    if (generated.size === 0 || !nuxt.options.dev) return;
    nuxt.hook("nitro:init", (nitro) => {
      nitro.hooks.hook("compiled", () =>
        updateTemplates({ filter: ({ filename }) => generated.has(filename) }),
      );
    });
  },
});

async function setupImports(
  nuxt: Nuxt,
  {
    options: { autoImports, experimental },
    resolver,
  }: { options: ResolvedModuleOptions; resolver: ReturnType<typeof createResolver> },
): Promise<void> {
  const client = await resolver.resolvePath("./runtime/app/client");
  const composable = await resolver.resolvePath("./runtime/app/use-endpoint-fetch");
  const sources: Record<AppImportName, string> = {
    $endpointFetch: client,
    useRequestEndpointFetch: client,
    useEndpointFetch: composable,
    endpointClient: client,
  };
  const strict = await resolver.resolvePath("./runtime/app/strict-endpoint-fetch");
  addImports(
    autoImports.app.map((name) => ({
      name,
      from: sources[name],
      ...(name === "useEndpointFetch" && experimental.strictEndpointFetch && { typeFrom: strict }),
    })),
  );
  addServerImports(autoImports.server.map((name) => ({ name, from: "h3-route-tools" })));
  if (autoImports.app.includes("useEndpointFetch")) {
    nuxt.options.optimization.keyedComposables.push({
      name: "useEndpointFetch",
      source: composable,
      argumentLength: 3,
    });
  }
}

function setupTypes(
  nuxt: Nuxt,
  { options: { types, checks, register }, from }: { options: ResolvedModuleOptions; from: string },
): string[] {
  const generated: string[] = [];
  const declared = types.routes || types.fetchdts;
  if (declared) {
    generated.push(DECLARATIONS);
    addTypeTemplate(
      {
        filename: DECLARATIONS,
        dependsOn: [],
        getContents: () =>
          renderDeclarations(routes(), {
            from,
            types,
            records: records(),
            typesModule: TYPES_MODULE,
          })!,
      },
      { nuxt: true, nitro: true },
    );
  }
  if (checks.params === "error" || (declared && register.length > 0)) {
    generated.push(CHECKS);
    addTemplate({
      filename: CHECKS,
      write: true,
      dependsOn: [],
      getContents: () =>
        renderChecks(routes(), {
          from,
          params: checks.params,
          records: declared ? records() : [],
          typesModule: TYPES_MODULE,
        })!,
    });
    nuxt.hook("prepare:types", ({ serverTsConfig }) => {
      (serverTsConfig.include ??= []).push(`./${CHECKS}`);
    });
  }
  return generated;
}

function routes(): ServedRoute[] {
  const nitro = tryUseNitro();
  return nitro ? typedRoutes(nitro) : [];
}

function own(): string[] {
  const nitro = tryUseNitro();
  return nitro ? moduleHandlers(nitro) : [];
}

function records(): RegisteredRecord[] {
  const nitro = tryUseNitro();
  return nitro ? registeredRecords(nitro) : [];
}
