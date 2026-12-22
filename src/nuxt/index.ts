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
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";
import {
  getModuleHandlers,
  getTypedRoutes,
  renderChecks,
  renderDeclarations,
  renderHeader,
  resolveRegisteredRecords,
  routeToolsServer,
} from "h3-route-tools/nitro/internal";
import { join } from "pathe";

import { setupNuxtFetch, setupServerRoutes } from "./nuxt-fetch.ts";
import { resolveModuleOptions, toNitroOptions } from "./options.ts";
import type { AppImportName, ModuleOptions } from "./options.ts";
import { setupClientSchemas } from "./schemas/index.ts";
import { MACRO_NAMES } from "./schemas/macro.ts";

export type {
  AppImportName,
  AutoImportName,
  ModuleOptions,
  NuxtOpenAPIMode,
  NuxtOpenAPIOptions,
  ServerImportName,
} from "./options.ts";
export type { RegisterEntry } from "h3-route-tools/nitro";
export type {
  MethodIssues,
  MethodlessRoutes,
  NitroRoutes,
  ParamsIssues,
  PreciseServerRoutes,
  RecordIssues,
  RegisteredRoutes,
  RouteFiles,
  ShadowIssues,
} from "./types.ts";
export type {
  NuxtHandlerTypes,
  RequestBodyOf,
  RequestHeadersOf,
  RequestQueryOf,
  ResponseBodyOf,
} from "./request-types.ts";

const TYPES_MODULE = "h3-route-tools/nuxt";
const DECLARATIONS_TEMPLATE = "route-tools/routes.d.ts";
const CHECKS_TEMPLATE = "route-tools/routes.check.ts";

/**
 * The Nuxt module of h3-route-tools, configured by the `routeTools` config key:
 *
 * - It registers the endpoint routes of every layer for `createEndpointFetch()`, and types Nuxt's `$fetch` and `useFetch` from the endpoint definitions. Plain handlers keep the types of the host's Nitro builder on both Nuxt 4.7 and Nuxt 5.
 * - It checks the params schemas, the methods of method files, and the record paths other routes take.
 * - It auto-imports the endpoint clients in the app, as `routeTools.autoImports` lists them: `$endpointFetch`, `useRequestEndpointFetch`, `useEndpointFetch` typed by the endpoint client, and the `endpointClient` add-on of `createUseFetch`. It auto-imports the endpoint helpers in the server.
 * - It serves the `defineEndpoints` records of `routeTools.register` under their routes, and an OpenAPI document with `routeTools.openapi`.
 * - It makes the endpoints' input schemas available in the app through `getEndpointSchemas`, unless `routeTools.experimental.clientSchemas` is `false`.
 *
 * A `register` handler path resolves against the app's root dir, as Nuxt resolves the paths of a layer's config. A layer names its own files through its `#layers/<name>` alias.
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
  async setup(moduleOptions, nuxt) {
    if (getNitroVersion(nuxt) !== 3) {
      throw new Error(
        "h3-route-tools/nuxt needs Nuxt on nitro v3: declare `nitro` in the dependencies of the root package.json",
      );
    }

    const options = resolveModuleOptions(moduleOptions);
    const { autoImports, experimental } = options;
    const resolver = createResolver(import.meta.url);

    if (options.openapi || options.register.length > 0) {
      nuxt.options.nitro.modules = [...(nuxt.options.nitro.modules ?? []), routeToolsServer];
      nuxt.options.nitro.routeTools = toNitroOptions(options);
    }

    const clientPath = await resolver.resolvePath("./runtime/app/client");
    const useEndpointFetchPath = await resolver.resolvePath("./runtime/app/use-endpoint-fetch");
    const schemasPath = await resolver.resolvePath("./runtime/app/schemas");
    const importSources: Record<AppImportName, string> = {
      $endpointFetch: clientPath,
      useRequestEndpointFetch: clientPath,
      useEndpointFetch: useEndpointFetchPath,
      endpointClient: clientPath,
      EndpointErrors: clientPath,
      getEndpointSchemas: schemasPath,
      useEndpointSchemas: schemasPath,
    };
    // Without the client schemas, nothing rewrites `getEndpointSchemas` calls
    const appImports = autoImports.app.filter(
      (name) => !MACRO_NAMES.includes(name) || experimental.clientSchemas,
    );
    addImports(
      appImports.map((name) => ({
        name,
        from: importSources[name],
        // #imports drops file extensions, so a path to an .mjs file loses its .d.mts declaration.
        typeFrom:
          name === "useEndpointFetch"
            ? "h3-route-tools/nuxt/internal"
            : "h3-route-tools/nuxt/runtime",
        ...(name === "EndpointErrors" && { type: true }),
      })),
    );
    addServerImports(autoImports.server.map((name) => ({ name, from: "h3-route-tools" })));

    if (autoImports.app.includes("useEndpointFetch")) {
      nuxt.options.optimization.keyedComposables.push({
        name: "useEndpointFetch",
        source: useEndpointFetchPath,
        argumentLength: 3,
      });
    }

    const templatesDir = join(nuxt.options.buildDir, "route-tools");
    addTypeTemplate(
      {
        filename: DECLARATIONS_TEMPLATE,
        dependsOn: [],
        getContents: () =>
          renderDeclarations(useTypedRoutes(), {
            from: templatesDir,
            records: useRegisteredRecords(),
            typesModule: TYPES_MODULE,
          }),
      },
      { nuxt: true, nitro: true },
    );
    addTemplate({
      filename: CHECKS_TEMPLATE,
      write: true,
      dependsOn: [],
      getContents: () =>
        renderChecks(useTypedRoutes(), {
          from: templatesDir,
          records: useRegisteredRecords(),
          typesModule: TYPES_MODULE,
        }) ?? `${renderHeader(TYPES_MODULE)}\n`,
    });
    nuxt.hook("prepare:types", ({ serverTsConfig }) => {
      (serverTsConfig.include ??= []).push(`./${CHECKS_TEMPLATE}`);
    });
    const regeneratedTemplates = [
      DECLARATIONS_TEMPLATE,
      CHECKS_TEMPLATE,
      ...setupNuxtFetch(nuxt, {
        routes: useTypedRoutes,
        records: useRegisteredRecords,
        from: templatesDir,
      }),
    ];

    if (experimental.clientSchemas) {
      setupClientSchemas(nuxt, {
        routes: useTypedRoutes,
        records: useRegisteredRecords,
        autoImported: appImports.filter((name) => MACRO_NAMES.includes(name)),
      });
    }

    setupServerRoutes(nuxt, {
      routes: useTypedRoutes,
      own: () => {
        const nitro = tryUseNitro();
        return nitro ? getModuleHandlers(nitro) : [];
      },
    });
    if (!nuxt.options.dev) return;

    nuxt.hook("nitro:init", (nitro) => {
      nitro.hooks.hook("compiled", () =>
        updateTemplates({
          filter: ({ filename }) => regeneratedTemplates.includes(filename),
        }),
      );
    });
  },
});

// #region internal

function useTypedRoutes(): ServedRoute[] {
  const nitro = tryUseNitro();
  return nitro ? getTypedRoutes(nitro) : [];
}

function useRegisteredRecords(): RegisteredRecord[] {
  const nitro = tryUseNitro();
  return nitro ? resolveRegisteredRecords(nitro) : [];
}

// #endregion
