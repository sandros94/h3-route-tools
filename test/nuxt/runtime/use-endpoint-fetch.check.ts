import { createUseFetch } from "#app/composables/fetch";
import { expectTypeOf } from "vitest";

import { endpointClient } from "../../../src/nuxt/runtime/app/client.ts";
import { useEndpointFetch } from "../../../src/nuxt/runtime/app/use-endpoint-fetch.ts";

// The declared type of `useEndpointFetch` is the one Nuxt infers for `createUseFetch` with the add-on.
export function checkDeclaredComposable() {
  expectTypeOf(useEndpointFetch).toEqualTypeOf(createUseFetch({ addons: [endpointClient] }));
}
