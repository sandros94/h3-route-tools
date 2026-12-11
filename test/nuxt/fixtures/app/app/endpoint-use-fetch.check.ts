import type {
  ErrorWire,
  InvalidBodyErrorWire,
  UnhandledErrorWire,
  ValidationErrorWire,
} from "h3-route-tools";
import { expectTypeOf } from "vitest";

type Product = { sku: string; name: string; price: number; stock: number };

export async function checkEndpointUseFetch() {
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

  // a getter or a ref of a concrete path, typed by the route it reaches as a string path is
  const stringPath = useEndpointFetch(`/api/catalog/${sku.value}/reviews`).data.value;
  const { data: byGetter } = useEndpointFetch(() => `/api/catalog/${sku.value}/reviews`);
  const path = computed(() => `/api/catalog/${sku.value}/reviews` as const);
  const { data: byRef } = useEndpointFetch(path);

  expectTypeOf(byGetter.value).toEqualTypeOf<Awaited<typeof stringPath>>();
  expectTypeOf(byRef.value).toEqualTypeOf<Awaited<typeof stringPath>>();
  // @ts-expect-error no endpoint answers the path the getter returns
  void useEndpointFetch(() => `/api/nope/${sku.value}`);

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
    body: JSON.stringify({ text: "mug" }),
    headers: { "content-type": "application/json" },
  });

  expectTypeOf(found.value).toEqualTypeOf<{ sku: string; name: string }[] | undefined>();
  expectTypeOf(error.value?.data).toEqualTypeOf<
    | ValidationErrorWire
    | InvalidBodyErrorWire
    | ErrorWire
    | UnhandledErrorWire
    | { message: string }
    | undefined
  >();
  expectTypeOf<EndpointErrors<"/api/catalog/search", "QUERY">>().toEqualTypeOf<{
    400: ValidationErrorWire | InvalidBodyErrorWire;
    404: { message: string };
    415: ErrorWire;
    422: ErrorWire;
    500: UnhandledErrorWire;
  }>();

  void useEndpointFetch("/api/catalog/search", {
    method: "QUERY",
    // @ts-expect-error ofetch serializes no QUERY body, so an object is sent as its text
    body: { text: "mug" },
    headers: { "content-type": "application/json" },
  });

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
