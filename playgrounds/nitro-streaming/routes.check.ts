import { createEndpointFetch } from "h3-route-tools/fetch";

const $fetch = createEndpointFetch({ baseURL: "http://localhost:3000" });

export async function checkRoutes() {
  const orders = await $fetch("/orders/export", { query: { format: "json" } });
  const found = await $fetch("/orders/search", { method: "QUERY", body: { status: "paid" } });
  const progress = await $fetch.raw("/jobs/:id/progress", {
    routerParams: { id: "reindex" },
    responseType: "stream",
  });

  // @ts-expect-error `/orders/search` is served by `search.query.ts` only
  await $fetch("/orders/search");
  // @ts-expect-error `format` is json or ndjson
  await $fetch("/orders/export", { query: { format: "csv" } });
  // @ts-expect-error no route matches
  await $fetch("/nope");

  const ids = Array.isArray(orders) ? orders.map((o) => o.id) : [];
  return { ids, totals: found.map((o) => o.total), status: progress.status };
}
