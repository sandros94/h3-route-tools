import { createUseFetch } from "#app/composables/fetch";
import type { FetchResult, KeysOf, TypedFetchRequest, UseFetch } from "nuxt/app";

import { endpointClient } from "./client.ts";
import type { EndpointClientOptions } from "./client.ts";

type Data = FetchResult<TypedFetchRequest, "get">;

/**
 * `useFetch` sending its requests through the endpoint client: a route pattern takes its
 * `routerParams`, each a value, a ref or a getter, and refetches when they change. During SSR a
 * local path is fetched in-process with the request headers forwarded. Paths and options are
 * typed as Nuxt types `useFetch`, so `routerParams` is not checked against the path and `QUERY`
 * is not accepted.
 *
 * @example
 * const { data } = await useEndpointFetch("/api/projects/:id/issues/:number", { routerParams: { id, number } });
 */
export const useEndpointFetch: UseFetch<
  Data,
  KeysOf<Data>,
  undefined,
  "",
  EndpointClientOptions
> = createUseFetch({ addons: [endpointClient] });
