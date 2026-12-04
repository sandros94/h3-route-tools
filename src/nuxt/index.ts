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
import {
  moduleHandlers,
  registeredRecords,
  renderChecks,
  renderDeclarations,
  routeToolsServer,
  typedRoutes,
} from "h3-route-tools/nitro";
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";

import { setupNuxtFetch, setupServerRoutes } from "./nuxt-fetch.ts";
import { resolveModuleOptions, toNitroOptions } from "./options.ts";
import type { AppImportName, ModuleOptions } from "./options.ts";
import { setupClientSchemas } from "./schemas/index.ts";

export type {
  AutoImportName,
  ModuleOptions,
  NuxtOpenAPIMode,
  NuxtOpenAPIOptions,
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
 * - It registers the endpoint routes of every layer for `createEndpointFetch()`, and types Nuxt's `$fetch` and `useFetch` from the endpoint definitions.
 * - It checks the params schemas, the methods of method files, and the record paths other routes take.
 * - It auto-imports the endpoint clients in the app, as `routeTools.autoImports` lists them: `$endpointFetch`, `useRequestEndpointFetch`, `useEndpointFetch` typed by the endpoint client, and the `endpointClient` add-on of `createUseFetch`. It auto-imports the endpoint helpers in the server.
 * - It serves the `defineEndpoints` records of `routeTools.register` under their routes, and an OpenAPI document with `routeTools.openapi`.
 * - It makes the endpoints' input schemas available in the app through `useEndpointSchemas`, unless `routeTools.experimental.clientSchemas` is `false`.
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
      useEndpointSchemas: schemasPath,
    };
    const endpointUseFetchPath = await resolver.resolvePath("./runtime/app/endpoint-use-fetch");
    // Without the client schemas, nothing rewrites `useEndpointSchemas` calls
    const appImports = autoImports.app.filter(
      (name) => name !== "useEndpointSchemas" || experimental.clientSchemas,
    );
    addImports(
      appImports.map((name) => ({
        name,
        from: importSources[name],
        ...(name === "useEndpointFetch" && { typeFrom: endpointUseFetchPath }),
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
          renderDeclarations(getTypedRoutes(), {
            from: templatesDir,
            records: getRegisteredRecords(),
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
        renderChecks(getTypedRoutes(), {
          from: templatesDir,
          records: getRegisteredRecords(),
          typesModule: TYPES_MODULE,
        }) ?? `// Generated by ${TYPES_MODULE}. Do not edit.\n`,
    });
    nuxt.hook("prepare:types", ({ serverTsConfig }) => {
      (serverTsConfig.include ??= []).push(`./${CHECKS_TEMPLATE}`);
    });
    const regeneratedTemplates = [
      DECLARATIONS_TEMPLATE,
      CHECKS_TEMPLATE,
      ...setupNuxtFetch(nuxt, {
        routes: getTypedRoutes,
        records: getRegisteredRecords,
        from: templatesDir,
      }),
    ];

    if (experimental.clientSchemas) {
      setupClientSchemas(nuxt, {
        routes: getTypedRoutes,
        records: getRegisteredRecords,
        runtime: schemasPath,
        autoImported: autoImports.app.includes("useEndpointSchemas"),
      });
    }
    setupServerRoutes(nuxt, { routes: getTypedRoutes, own: getOwnHandlers });
    if (!nuxt.options.dev) return;

    nuxt.hook("nitro:init", (nitro) => {
      nitro.hooks.hook("compiled", () =>
        updateTemplates({
          filter: ({ filename }) =>
            regeneratedTemplates.some(
              (name) => filename === name || filename.startsWith(`${name}/`),
            ),
        }),
      );
    });
  },
});

// #region internal

function getTypedRoutes(): ServedRoute[] {
  const nitro = tryUseNitro();

  return nitro ? typedRoutes(nitro) : [];
}

function getOwnHandlers(): string[] {
  const nitro = tryUseNitro();

  return nitro ? moduleHandlers(nitro) : [];
}

function getRegisteredRecords(): RegisteredRecord[] {
  const nitro = tryUseNitro();

  return nitro ? registeredRecords(nitro) : [];
}

// #endregion
