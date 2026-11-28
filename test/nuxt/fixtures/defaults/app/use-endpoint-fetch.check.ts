import { endpointClient } from "h3-route-tools/nuxt/runtime";
import { expectTypeOf } from "vitest";

export async function checkUseEndpointFetch() {
  expectTypeOf(useEndpointFetch).toEqualTypeOf(createUseFetch({ addons: [endpointClient] }));

  const { data } = await useEndpointFetch("/api/item");
  expectTypeOf(data.value).toEqualTypeOf<{ id: number } | undefined>();
}
