import { createEndpointFetch } from "h3-route-tools/fetch";
import type { EndpointFetch, EndpointRoutes, FetchInstance } from "h3-route-tools/fetch";
import { $fetch } from "#build/fetch";
import { defineUseFetchAddon, useRequestFetch } from "nuxt/app";
import { toValue } from "vue";
import type { MaybeRefOrGetter } from "vue";

interface Stringable {
  toString(): string;
}

type ParamsSource = MaybeRefOrGetter<
  Readonly<Record<string, MaybeRefOrGetter<Stringable | null | undefined>>>
>;

/**
 * The options {@link endpointClient} adds to a `createUseFetch` composable.
 *
 * @example
 * const options: EndpointClientOptions = { params: { id: "web", number } };
 */
export interface EndpointClientOptions {
  /**
   * The values of the request path's params, each a value, a ref or a getter, or the whole record
   * as a ref or a getter. A change refetches with the new values. The names are not checked
   * against the path, a missing one failing the request.
   */
  params?: ParamsSource;
}

const clients = new WeakMap<FetchInstance, EndpointFetch<EndpointRoutes>>();

function clientOf(instance: FetchInstance): EndpointFetch<EndpointRoutes> {
  let client = clients.get(instance);
  if (!client) {
    client = createEndpointFetch({ $fetch: instance });
    clients.set(instance, client);
  }
  return client;
}

/**
 * An endpoint client over Nuxt's `$fetch`, typed by the app's endpoints. During SSR it calls the
 * endpoints in-process without forwarding the request headers, in the browser it fetches them over
 * the network. Use {@link useRequestEndpointFetch} to forward the headers during SSR.
 *
 * @example
 * const issue = await $endpointFetch("/api/projects/:id/issues/:number", { params: { id, number } });
 */
export const $endpointFetch: EndpointFetch<EndpointRoutes> = /* @__PURE__ */ clientOf($fetch);

/**
 * The endpoint client over `useRequestFetch()`, typed by the app's endpoints: during SSR it calls
 * the endpoints in-process with the request headers and cookies forwarded, in the browser it
 * fetches them over the network. Call it where `useRequestFetch` can be called, such as a
 * component setup, then use the client inside `useAsyncData`.
 *
 * @example
 * const api = useRequestEndpointFetch();
 * const { data } = await useAsyncData("me", () => api("/api/me"));
 */
export function useRequestEndpointFetch(): EndpointFetch<EndpointRoutes> {
  return clientOf(useRequestFetch());
}

const PARAMS = new WeakMap<object, ParamsSource | undefined>();

function resolveParams(source: ParamsSource | undefined): Record<string, string> | undefined {
  const params = toValue(source);
  if (!params) return undefined;
  const resolved: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    const unwrapped = toValue(value);
    if (unwrapped !== undefined && unwrapped !== null) resolved[name] = String(unwrapped);
  }
  return resolved;
}

function isLocal(request: string, baseURL: unknown): boolean {
  const base = toValue(baseURL as MaybeRefOrGetter<string | undefined>);
  return request[0] === "/" && request[1] !== "/" && (!base || base[0] === "/");
}

/**
 * A `createUseFetch` add-on sending the composable's requests through the endpoint client: a
 * route pattern with `params`, JSON value bodies and `QUERY` behave as `createEndpointFetch` sends
 * them, and the resolved `params` are part of the key. During SSR a local path is fetched
 * in-process with the request headers forwarded, as `useFetch` does. A `$fetch` option is the
 * instance the client builds on. The composable keeps Nuxt's typing of its paths and options,
 * `params` included as {@link EndpointClientOptions} types them.
 *
 * @example
 * export const useLazyEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient] });
 * const { data } = await useLazyEndpointFetch("/api/projects/:id", { params: { id } });
 */
export const endpointClient = defineUseFetchAddon<EndpointClientOptions>({
  key: (options) => resolveParams(PARAMS.get(options)) ?? null,
  setup(options) {
    const { params, $fetch: instance } = options;
    PARAMS.set(options, params);
    delete options.params;
    const send = (request: string, init: Record<string, unknown>) => {
      const base: FetchInstance =
        (instance as FetchInstance | undefined) ??
        (isLocal(request, init.baseURL) ? useRequestFetch() : $fetch);
      return clientOf(base)(request as never, { ...init, params: resolveParams(params) } as never);
    };
    options.$fetch = send as unknown as typeof options.$fetch;
  },
});
