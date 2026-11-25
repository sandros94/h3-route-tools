import { join } from "node:path";

import {
  addImports,
  addServerImports,
  addTemplate,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  tryUseNitro,
  updateTemplates,
} from "@nuxt/kit";
import type {} from "@nuxt/nitro-v3-server/augments";
import type { Nuxt } from "@nuxt/schema";
import routeToolsNitro, {
  registeredRecords,
  renderChecks,
  renderDeclarations,
  resolvable,
  typedRoutes,
} from "route-tools-nitro";
import type { RegisteredRecord, ServedRoute } from "route-tools-nitro";

import { nitroOptions, resolveModuleOptions } from "./options.ts";
import type { ModuleOptions, ResolvedModuleOptions } from "./options.ts";
import { setupPreciseFetch } from "./precise.ts";

export type { ModuleOptions, NuxtOpenAPIMode, NuxtOpenAPIOptions } from "./options.ts";
export type { RegisterEntry } from "route-tools-nitro";

const TYPES_MODULE = "route-tools-nuxt/types";
const DECLARATIONS = "route-tools/routes.d.ts";
const CHECKS = "route-tools/routes.check.ts";
const SERVER_IMPORTS = ["defineEndpoint", "defineEndpoints", "getEndpointInput"] as const;

/**
 * The Nuxt module of h3-route-tools, configured by the `routeTools` config key. It registers the
 * endpoint routes of every layer for `createEndpointFetch()` and `useEndpointFetch()`, checks
 * their params schemas, auto-imports the endpoint helpers in the server, serves the
 * `defineEndpoints` records of `routeTools.register` under their routes, and serves an OpenAPI
 * document with `routeTools.openapi`. A `register` handler path resolves against the app's root
 * dir as Nuxt resolves the paths of a layer's config, so a layer names its own files through its
 * `#layers/<name>` alias.
 *
 * @example
 * export default defineNuxtConfig({
 *   modules: ["route-tools-nuxt"],
 *   routeTools: {
 *     register: [{ route: "/api/catalog", handler: "#layers/base/server/reviews" }],
 *     openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } },
 *   },
 * });
 */
export default defineNuxtModule<ModuleOptions>({
  meta: { name: "route-tools", configKey: "routeTools" },
  setup(raw, nuxt) {
    if (nuxt.options._nitroMajor !== 3) {
      throw new Error(
        "route-tools-nuxt needs Nuxt on nitro v3: declare `nitro` in the dependencies of the root package.json and install `@nuxt/nitro-v3-server`",
      );
    }
    const options = resolveModuleOptions(raw);
    if (options.types.fetchdts && !resolvable("fetchdts", { from: nuxt.options.rootDir })) {
      throw new Error("routeTools.types.fetchdts needs the `fetchdts` package: install it");
    }
    const resolver = createResolver(import.meta.url);
    if (options.openapi || options.register.length > 0) {
      nuxt.options.nitro.modules = [...(nuxt.options.nitro.modules ?? []), routeToolsNitro];
      nuxt.options.nitro.routeTools = nitroOptions(options);
    }
    addServerImports(SERVER_IMPORTS.map((name) => ({ name, from: "h3-route-tools" })));
    addImports({
      name: "useEndpointFetch",
      from: resolver.resolve("./runtime/app/endpoint-fetch"),
    });
    const from = join(nuxt.options.buildDir, "route-tools");
    const generated = new Set(setupTypes(nuxt, { options, from }));
    if (options.fetch.precise) {
      for (const filename of setupPreciseFetch(nuxt, { routes, from })) generated.add(filename);
    }
    if (generated.size === 0 || !nuxt.options.dev) return;
    nuxt.hook("nitro:init", (nitro) => {
      nitro.hooks.hook("compiled", () =>
        updateTemplates({ filter: ({ filename }) => generated.has(filename) }),
      );
    });
  },
});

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

function records(): RegisteredRecord[] {
  const nitro = tryUseNitro();
  return nitro ? registeredRecords(nitro) : [];
}
