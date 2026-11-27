export async function checkStrictComposable() {
  const sku = ref("mug");
  const { data: product } = await useEndpointFetch("/api/catalog/:sku", { routerParams: { sku } });
  const price: number | undefined = product.value?.price;

  // @ts-expect-error a pattern path needs its params
  await useEndpointFetch("/api/catalog/:sku");

  // @ts-expect-error id is not a param of the route
  await useEndpointFetch("/api/catalog/:sku", { routerParams: { sku, id: 1 } });

  const { data: updated } = await useEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    routerParams: { sku },
    body: { price: 10, stock: 3 },
  });
  const stock: number | undefined = updated.value?.stock;

  await useEndpointFetch("/api/catalog/:sku", {
    method: "PUT",
    routerParams: { sku },
    // @ts-expect-error the stock is a number
    body: { price: 10, stock: "3" },
  });

  const { data: reviews } = await useEndpointFetch("/api/catalog/:sku/reviews", {
    routerParams: () => ({ sku: sku.value }),
  });
  const rating: number | undefined = reviews.value?.[0]?.rating;

  const { data: found, error } = await useEndpointFetch("/api/catalog/search", {
    method: "QUERY",
    body: { text: "mug", maxPrice: 20 },
  });
  const name: string | undefined = found.value?.[0]?.name;
  const message: string | undefined = error.value?.data?.message;

  await useEndpointFetch("/api/catalog/search", {
    method: "QUERY",
    // @ts-expect-error the text is required
    body: { maxPrice: 20 },
  });

  const { data: skus } = await useEndpointFetch("/api/catalog", {
    query: { inStock: "true" },
    transform: (products) => products.map((product) => product.sku),
    default: () => [],
  });
  const first: string | undefined = skus.value[0];

  // @ts-expect-error no endpoint answers /api/carts
  await useEndpointFetch("/api/carts");

  return { price, stock, rating, name, message, first };
}

const useLazyEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient] });

// A variant composed with createUseFetch is typed by Nuxt, its params loose.
export async function checkComposedVariant() {
  const { data, status } = useLazyEndpointFetch("/api/catalog/:sku", {
    routerParams: { sku: "tee" },
  });
  const name: string | undefined = data.value?.name;
  const pending: boolean = status.value === "pending";
  await useLazyEndpointFetch("/api/catalog/:sku", { routerParams: { id: 1 } });
  return { name, pending };
}
