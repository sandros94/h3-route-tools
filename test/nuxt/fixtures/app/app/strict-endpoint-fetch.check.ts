import type { ErrorWire } from "h3-route-tools";
import { expectTypeOf } from "vitest";

type Product = { sku: string; name: string; price: number; stock: number };

export async function checkStrictEndpointFetch() {
  const sku = ref("mug");

  const { data: product } = useEndpointFetch("/api/catalog/:sku", {
    routerParams: { sku },
  });
  expectTypeOf(product.value).toEqualTypeOf<Product | undefined>();

  const { data: reviews } = useEndpointFetch("/api/catalog/:sku/reviews", {
    routerParams: () => ({ sku: sku.value }),
    transform: (list) => list.map(({ rating }) => rating),
    default: () => [],
  });
  expectTypeOf(reviews.value).toExtend<number[]>();

  // @ts-expect-error a pattern path needs its params
  void useEndpointFetch("/api/catalog/:sku");

  // @ts-expect-error id is not a param of the route
  void useEndpointFetch("/api/catalog/:sku", { routerParams: { sku, id: 1 } });

  const { data: updated } = useEndpointFetch("/api/catalog/mug", {
    method: "PUT",
    body: { price: 10, stock: 3 },
  });
  expectTypeOf(updated.value).toEqualTypeOf<Product | undefined>();

  void useEndpointFetch("/api/catalog/mug", {
    method: "PUT",
    // @ts-expect-error the stock is a number
    body: { price: 10, stock: "3" },
  });

  const { data: found, error } = useEndpointFetch("/api/catalog/search", {
    method: "QUERY",
    body: { text: "mug" },
  });
  expectTypeOf(found.value).toEqualTypeOf<{ sku: string; name: string }[] | undefined>();
  expectTypeOf(error.value?.data).toEqualTypeOf<ErrorWire | { message: string } | undefined>();

  // @ts-expect-error the text is required
  void useEndpointFetch("/api/catalog/search", { method: "QUERY", body: {} });

  const { data: picked } = useEndpointFetch("/api/catalog/mug", { pick: ["name"] });
  expectTypeOf(picked.value).toEqualTypeOf<{ name: string } | undefined>();
  // @ts-expect-error the price was not picked
  expectTypeOf<NonNullable<typeof picked.value>>().toHaveProperty("price");

  const { data: health } = useEndpointFetch("/api/health");
  expectTypeOf(health.value).toEqualTypeOf<{ ok: boolean; checkedAt: string } | undefined>();

  // a followed redirect fails with the error of its target
  const { data: moved, error: movedError } = useEndpointFetch("/api/go");
  expectTypeOf(moved.value).toEqualTypeOf<unknown>();
  expectTypeOf(movedError.value?.data).toEqualTypeOf<unknown>();

  // @ts-expect-error no endpoint answers /api/nope
  void useEndpointFetch("/api/nope");
}
