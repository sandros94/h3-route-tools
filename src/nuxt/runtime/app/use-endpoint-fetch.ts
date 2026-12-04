import type { FetchResult, KeysOf, TypedFetchRequest, UseFetch } from "nuxt/app";

import { createUseFetch } from "#app/composables/fetch";

import { endpointClient } from "./client.ts";
import type { EndpointClientOptions } from "./client.ts";

/**
 * `useFetch` sending its requests through the endpoint client. A route pattern takes its `routerParams`, each a value, a ref or a getter, and refetches when they change. During SSR, a local path is fetched in-process with the request headers forwarded. The module types its auto-import as `EndpointUseFetch`, by the endpoint client.
 *
 * @example
 * const { data } = await useEndpointFetch("/api/projects/:id/issues/:number", { routerParams: { id, number } });
 */
export const useEndpointFetch: UseFetch<
  UntypedFetchResult,
  KeysOf<UntypedFetchResult>,
  undefined,
  "",
  EndpointClientOptions
> = /* @__PURE__ */ createUseFetch({ addons: [endpointClient] });

type UntypedFetchResult = FetchResult<TypedFetchRequest, "get">;
