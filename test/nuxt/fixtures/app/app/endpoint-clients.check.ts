import { endpointClient as importedClient } from "h3-route-tools/nuxt/runtime";
import { expectTypeOf } from "vitest";

type Product = { sku: string; name: string; price: number; stock: number };

export async function checkEndpointClients() {
  expectTypeOf(await $endpointFetch("/api/me")).toEqualTypeOf<{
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
  await $endpointFetch("/api/catalog/:sku", { routerParams: {} });

  // @ts-expect-error a plain handler answers no endpoint operation
  await $endpointFetch("/api/health");

  // @ts-expect-error no endpoint answers /api/nope
  await $endpointFetch("/api/nope");

  expectTypeOf(useRequestEndpointFetch()).toEqualTypeOf($endpointFetch);
  expectTypeOf(endpointClient).toEqualTypeOf(importedClient);
}

export async function checkComposedEndpointFetch() {
  const useComposedEndpointFetch = createUseFetch({ addons: [importedClient] });
  const { data } = await useComposedEndpointFetch("/api/catalog/:sku", {
    routerParams: { sku: "mug" },
  });
  expectTypeOf(data.value).toEqualTypeOf<Product | undefined>();
}
