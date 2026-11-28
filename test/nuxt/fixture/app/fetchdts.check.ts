import type { FetchdtsRoutes } from "h3-route-tools/nuxt";
import { expectTypeOf } from "vitest";

const useRoutesFetch = createUseFetch({ routes: {} as FetchdtsRoutes });

export async function checkFetchdtsRoutes() {
  const { data } = await useRoutesFetch("/api/catalog/mug/reviews");
  expectTypeOf(data.value).toEqualTypeOf<
    { sku: string; rating: number; text: string }[] | undefined
  >();

  // @ts-expect-error no route answers /api/nope
  await useRoutesFetch("/api/nope");
}
