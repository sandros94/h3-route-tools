import type { Nitro, NitroModule } from "nitro/types";

import { setupOpenAPI } from "./openapi.ts";
import { resolveOptions } from "./options.ts";
import { resolveRegisteredRecords, setupRegister } from "./register.ts";

/**
 * The serving part of the nitro module. It serves the `defineEndpoints` records of `routeTools.register` under their routes and, with `routeTools.openapi`, the OpenAPI document. It writes no route types, for a host framework that generates them itself, as the Nuxt module does.
 *
 * @internal
 * @example
 * nuxt.options.nitro.modules = [...(nuxt.options.nitro.modules ?? []), routeToolsServer];
 */
export const routeToolsServer: Omit<NitroModule, "setup"> & { setup(nitro: Nitro): void } = {
  name: "route-tools",
  setup(nitro) {
    const { openapi } = resolveOptions(nitro.options.routeTools);

    setupRegister(nitro, resolveRegisteredRecords(nitro));
    if (openapi) setupOpenAPI(nitro, openapi);
  },
};
