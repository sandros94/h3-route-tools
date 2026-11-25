import { useEndpointFetch as useStableEndpointFetch } from "../../route-tools-nuxt/src/runtime/app/use-endpoint-fetch.ts";

// Without `experimental.strictEndpointFetch`, Nuxt types the composable's paths and options.
export async function checkStableComposable() {
  const sku = ref("mug");
  const { data: product } = await useStableEndpointFetch("/api/catalog/:sku", { params: { sku } });
  const price: number | undefined = product.value?.price;

  const { data: updated } = await useStableEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    params: { sku },
    body: { price: 10, stock: 3 },
  });
  const stock: number | undefined = updated.value?.stock;

  // Nuxt types a file without a method suffix as one handler for every method, its body loose
  await useStableEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    params: { sku },
    body: { price: 10, stock: "3" },
  });

  // Nuxt's route types leave out the routes of registered records
  // @ts-expect-error no Nuxt route answers /api/catalog/:sku/reviews
  await useStableEndpointFetch("/api/catalog/:sku/reviews", { params: { sku } });

  // @ts-expect-error no route answers /api/carts
  await useStableEndpointFetch("/api/carts");

  // params are not tied to the path and QUERY is not a method
  await useStableEndpointFetch("/api/catalog/:sku");
  await useStableEndpointFetch("/api/catalog/:sku", { params: { id: 1 } });
  // @ts-expect-error QUERY is not a method of Nuxt's typed fetch
  await useStableEndpointFetch("/api/catalog/search", { method: "QUERY", body: { text: "mug" } });

  const { error } = await useStableEndpointFetch("/api/catalog/:sku", { params: { sku } });
  const data: unknown = error.value?.data;

  return { price, stock, data };
}
