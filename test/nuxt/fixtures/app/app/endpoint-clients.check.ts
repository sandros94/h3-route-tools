import { endpointClient as importedClient } from "h3-route-tools/nuxt/runtime";
import { expectTypeOf } from "vitest";

import { $endpointFetch as fetchEndpoint, useEndpointFetch as useEndpoint } from "#imports";

type Product = { sku: string; name: string; price: number; stock: number };

export async function checkEndpointClients() {
  expectTypeOf(await fetchEndpoint("/api/me")).toEqualTypeOf<{
    session: string | null;
    network: boolean;
  }>();

  expectTypeOf(
    await $endpointFetch("/api/catalog/:sku", { routerParams: { sku: "mug" } }),
  ).toEqualTypeOf<Product>();
  expectTypeOf(await $endpointFetch("/api/catalog/mug", { method: "DELETE" })).toEqualTypeOf<{
    removed: string;
  }>();
  expectTypeOf(
    await $endpointFetch("/api/catalog/:sku/reviews", { routerParams: { sku: "mug" } }),
  ).toEqualTypeOf<{ sku: string; rating: number; text: string }[]>();

  // @ts-expect-error the sku param is required
  await fetchEndpoint("/api/catalog/:sku", { routerParams: {} });

  expectTypeOf(useEndpoint("/api/catalog/mug").data.value).toEqualTypeOf<Product | undefined>();
  // @ts-expect-error #imports must also require the sku param
  void useEndpoint("/api/catalog/:sku");

  expectTypeOf(await $endpointFetch("/api/health")).toEqualTypeOf<{
    ok: boolean;
    checkedAt: string;
  }>();
  expectTypeOf(await $endpointFetch("/api/health", { method: "HEAD" })).toEqualTypeOf<undefined>();

  // @ts-expect-error no endpoint answers /api/nope
  await $endpointFetch("/api/nope");

  expectTypeOf(useRequestEndpointFetch()).toEqualTypeOf($endpointFetch);
  expectTypeOf(endpointClient).toEqualTypeOf(importedClient);
}

export async function checkComposedEndpointFetch() {
  const useComposedEndpointFetch = createUseFetch({ addons: [importedClient] });
  const { data } = useComposedEndpointFetch("/api/catalog/:sku", {
    routerParams: { sku: "mug" },
  });

  expectTypeOf(data.value).toEqualTypeOf<Product | undefined>();

  // Typed by the handler's return, no response schema declared
  const { data: reviews } = useComposedEndpointFetch("/api/catalog/:sku/reviews", {
    routerParams: { sku: "mug" },
  });

  expectTypeOf(reviews.value).toEqualTypeOf<
    { sku: string; rating: number; text: string }[] | undefined
  >();
}
