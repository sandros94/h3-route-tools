export async function checkComposable() {
  const sku = ref("mug");
  const { data: product } = await useEndpointFetch("/api/catalog/:sku", { params: { sku } });
  const price: number | undefined = product.value?.price;

  const { data: updated } = await useEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    params: { sku },
    body: { price: 10, stock: 3 },
  });
  const stock: number | undefined = updated.value?.stock;

  // Nuxt types a file without a method suffix as one handler for every method, its body loose
  await useEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    params: { sku },
    body: { price: 10, stock: "3" },
  });

  // Nuxt's route types leave out the routes of registered records
  // @ts-expect-error no Nuxt route answers /api/catalog/:sku/reviews
  await useEndpointFetch("/api/catalog/:sku/reviews", { params: { sku } });

  // @ts-expect-error no route answers /api/carts
  await useEndpointFetch("/api/carts");

  return { price, stock };
}

const useLazyEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient] });

export async function checkComposedVariant() {
  const { data, status } = useLazyEndpointFetch("/api/catalog/:sku", { params: { sku: "tee" } });
  const name: string | undefined = data.value?.name;
  const pending: boolean = status.value === "pending";
  return { name, pending };
}
