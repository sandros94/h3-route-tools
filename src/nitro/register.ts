import { pathToFileURL } from "node:url";

import { resolveModulePath } from "exsolve";
import type { RoutePath } from "h3-route-tools";
import type { Nitro } from "nitro/types";
import { isAbsolute, resolve } from "pathe";
import { resolveAlias } from "pathe/utils";

import { resolveOptions } from "./options.ts";
import type { RegisterEntry } from "./options.ts";

/**
 * A record of `routeTools.register` with its handler resolved: `specifier` is what the generated modules import, an absolute path or a package specifier, and `module` the virtual handler serving it.
 *
 * @example
 * const record: RegisteredRecord = {
 *   route: "/api",
 *   handler: "./server/lib/api.ts",
 *   specifier: "/app/server/lib/api.ts",
 *   module: "#route-tools/register/0",
 * };
 */
export interface RegisteredRecord {
  readonly route: RoutePath;
  readonly handler: string;
  readonly specifier: string;
  readonly module: string;
}

/**
 * The extensions a module nitro loads may have, tried in order when a path names none.
 *
 * @example
 * resolveModulePath(path, { extensions: MODULE_EXTENSIONS, try: true });
 */
export const MODULE_EXTENSIONS = [".ts", ".mts", ".js", ".mjs"];

/**
 * The records nitro registers, as its `routeTools.register` option lists them.
 *
 * @internal
 * @example
 * const records = resolveRegisteredRecords(nitro);
 */
export function resolveRegisteredRecords(nitro: Nitro): RegisteredRecord[] {
  return resolveRecords(resolveOptions(nitro.options.routeTools).register, nitro.options);
}

/**
 * Resolves the handlers of `routeTools.register` entries, after nitro's `alias`: a path starting with `./` or `../` against `rootDir` and an absolute path as is, both with or without their extension, and anything else as a package specifier from `rootDir`. Throws when a handler does not resolve.
 *
 * @internal
 * @example
 * const records = resolveRecords(register, { rootDir: nitro.options.rootDir, alias: nitro.options.alias });
 */
export function resolveRecords(
  register: readonly RegisterEntry[],
  { rootDir, alias = {} }: { rootDir: string; alias?: Record<string, string> },
): RegisteredRecord[] {
  return register.map(({ route, handler }, index) => {
    const aliased = resolveAlias(handler, alias);
    const isPath = isAbsolute(aliased) || /^\.\.?\//.test(aliased);

    const resolved = resolveModulePath(isPath ? resolve(rootDir, aliased) : aliased, {
      from: pathToFileURL(`${rootDir}/`),
      extensions: MODULE_EXTENSIONS,
      try: true,
    });
    if (!resolved) {
      const hint =
        !isPath &&
        resolveModulePath(resolve(rootDir, aliased), { extensions: MODULE_EXTENSIONS, try: true })
          ? `: write a path as ./${aliased}`
          : "";
      throw new Error(
        `routeTools.register[${index}].handler: '${handler}' does not resolve from ${rootDir}${hint}`,
      );
    }

    return {
      route: route as RoutePath,
      handler,
      specifier: isPath ? resolved : aliased,
      module: `#route-tools/register/${index}`,
    };
  });
}

/**
 * The nitro route serving a record: every path under its prefix.
 *
 * @example
 * toRecordRoute({ route: "/api" }); // "/api/**"
 */
export function toRecordRoute({ route }: Pick<RegisteredRecord, "route">): string {
  return `${route === "/" ? "" : route}/**`;
}

/**
 * The module of the h3 app serving a record under its prefix, which throws when the module's default export is not a `defineEndpoints` record. Its `app` export holds the record under its prefix, as the generated types and the OpenAPI document describe it, and its default export mounts that app under nitro's `base` URL, where nitro's router serves the prefix.
 *
 * @internal
 * @example
 * nitro.options.virtual[record.module] = () => renderRecordHandler(record, { base: nitro.options.baseURL });
 */
export function renderRecordHandler(
  { route, handler, specifier }: Pick<RegisteredRecord, "route" | "handler" | "specifier">,
  { base }: { base: string },
): string {
  const message = `routeTools.register '${route}': the default export of '${handler}' is not a defineEndpoints record: serve a plain handler as a route file`;

  return `import { H3 } from "nitro/h3";
import { defineEndpoints } from "h3-route-tools";
import * as record from ${JSON.stringify(specifier)};

const endpoints = record.default;
if (typeof endpoints !== "function" || !Object.hasOwn(endpoints, "~endpoints")) {
  throw new TypeError(${JSON.stringify(message)});
}

export const app = new H3().register(defineEndpoints({ ${JSON.stringify(route)}: endpoints }));

export default new H3().mount(${JSON.stringify(base)}, app);
`;
}

/**
 * Serves each record on {@link toRecordRoute} from its virtual {@link renderRecordHandler} module.
 *
 * @example
 * setupRegister(nitro, resolveRegisteredRecords(nitro));
 */
export function setupRegister(nitro: Nitro, records: readonly RegisteredRecord[]): void {
  for (const record of records) {
    nitro.options.virtual[record.module] = () =>
      renderRecordHandler(record, { base: nitro.options.baseURL });
    nitro.options.handlers.push({
      route: toRecordRoute(record),
      handler: record.module,
      lazy: true,
    });
  }
}
