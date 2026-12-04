import type { EndpointRoutes } from "h3-route-tools/fetch";
import type { ToFetchdts } from "h3-route-tools/fetchdts";
import { expectTypeOf } from "vitest";

const useRoutesFetch = createUseFetch({ routes: {} as ToFetchdts<EndpointRoutes> });

export async function checkFetchdtsRoutes() {
  const { data } = useRoutesFetch("/api/catalog/mug/reviews");

  expectTypeOf(data.value).toEqualTypeOf<
    { sku: string; rating: number; text: string }[] | undefined
  >();

  // @ts-expect-error no route answers /api/nope
  void useRoutesFetch("/api/nope");
}
