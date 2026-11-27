import { useEndpointFetch as useStableEndpointFetch } from "../../../src/nuxt/runtime/app/use-endpoint-fetch.ts";

// Without `experimental.strictEndpointFetch`, Nuxt types the composable's paths and options.
export async function checkStableComposable() {
  const sku = ref("mug");
  const { data: product } = await useStableEndpointFetch("/api/catalog/:sku", {
    routerParams: { sku },
  });
  const price: number | undefined = product.value?.price;

  const { data: updated } = await useStableEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    routerParams: { sku },
    body: { price: 10, stock: 3 },
  });
  const stock: number | undefined = updated.value?.stock;

  // With `types.nuxtFetch`, Nuxt types a file without a method suffix per method
  await useStableEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    routerParams: { sku },
    // @ts-expect-error the stock is a number
    body: { price: 10, stock: "3" },
  });

  // With `types.nuxtFetch`, Nuxt types the routes of registered records
  const { data: reviews } = await useStableEndpointFetch("/api/catalog/:sku/reviews", {
    routerParams: { sku },
  });
  const rating: number | undefined = reviews.value?.[0]?.rating;

  // @ts-expect-error no route answers /api/carts
  await useStableEndpointFetch("/api/carts");

  // routerParams are not tied to the path and QUERY is not a method
  await useStableEndpointFetch("/api/catalog/:sku");
  await useStableEndpointFetch("/api/catalog/:sku", { routerParams: { id: 1 } });
  // @ts-expect-error QUERY is not a method of Nuxt's typed fetch
  await useStableEndpointFetch("/api/catalog/search", { method: "QUERY", body: { text: "mug" } });

  const { error } = await useStableEndpointFetch("/api/catalog/:sku", { routerParams: { sku } });
  const data: unknown = error.value?.data;

  return { price, stock, rating, data };
}
