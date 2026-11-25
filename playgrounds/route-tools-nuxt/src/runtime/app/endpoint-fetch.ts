import { createEndpointFetch } from "h3-route-tools/fetch";
import type { EndpointFetch, EndpointRoutes } from "h3-route-tools/fetch";
import { useRequestFetch } from "nuxt/app";
import type { $Fetch } from "ofetch";

/**
 * An endpoint client typed by the app's endpoints, built on `useRequestFetch()`: during SSR it
 * calls the endpoints in-process with the request headers forwarded, in the browser it fetches
 * them over the network. Call it where `useRequestFetch` can be called, such as a component
 * setup, then use the client inside `useAsyncData`.
 *
 * @example
 * const api = useEndpointFetch();
 * const { data } = await useAsyncData("issues", () => api("/api/projects/:id/issues", { params: { id } }));
 */
export function useEndpointFetch(): EndpointFetch<EndpointRoutes> {
  return createEndpointFetch({ $fetch: useRequestFetch() as unknown as $Fetch });
}
