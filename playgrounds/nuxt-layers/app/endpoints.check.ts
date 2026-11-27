import { createEndpointFetch } from "h3-route-tools/fetch";

export async function checkLayeredRoutes() {
  const api = createEndpointFetch();

  const products = await api("/api/catalog", { query: { inStock: "true" } });
  const sku: string | undefined = products[0]?.sku;

  const product = await api("/api/catalog/:sku", { routerParams: { sku: "mug" } });
  const price: number = product.price;

  const updated = await api("/api/catalog/mug", { method: "PUT", body: { price: 10, stock: 3 } });
  const stock: number = updated.stock;

  // @ts-expect-error the catalog item answers no DELETE
  await api("/api/catalog/mug", { method: "DELETE" });

  await api("/api/catalog/mug", {
    method: "PUT",
    // @ts-expect-error the stock is a number
    body: { price: 10, stock: "3" },
  });

  const order = await api("/api/orders", { method: "POST", body: { sku: "mug", quantity: 2 } });
  const id: string = order.id;

  // @ts-expect-error the quantity is required
  await api("/api/orders", { method: "POST", body: { sku: "mug" } });

  // @ts-expect-error no endpoint answers /api/carts
  await api("/api/carts");

  const reviews = await api("/api/catalog/:sku/reviews", { routerParams: { sku: "mug" } });
  const rating: number | undefined = reviews[0]?.rating;

  const review = await api("/api/catalog/tee/reviews", {
    method: "POST",
    body: { rating: 4, text: "Soft" },
  });
  const text: string = review.text;

  // @ts-expect-error a rating is a number
  await api("/api/catalog/tee/reviews", { method: "POST", body: { rating: "4", text: "Soft" } });

  return { sku, price, stock, id, rating, text };
}

export async function checkStockFetch() {
  const order = await $fetch("/api/orders", { method: "POST", body: { sku: "tee", quantity: 1 } });
  const quantity: number = order.quantity;

  await $fetch("/api/orders", {
    method: "POST",
    // @ts-expect-error the quantity is a number
    body: { sku: "tee", quantity: "1" },
  });

  const me = await useRequestEndpointFetch()("/api/me");
  const session: string | null = me.session;

  const product = await $endpointFetch("/api/catalog/:sku", { routerParams: { sku: "mug" } });
  const price: number = product.price;

  // @ts-expect-error the sku param is required
  await $endpointFetch("/api/catalog/:sku", { routerParams: {} });

  // @ts-expect-error no endpoint answers /api/carts
  await useRequestEndpointFetch()("/api/carts");

  return { quantity, session, price };
}
