import { createEndpointFetch } from "h3-route-tools/fetch";
import type {
  EndpointFetch,
  EndpointRouterParams,
  EndpointRoutes,
  FetchInstance,
} from "h3-route-tools/fetch";
import { $fetch } from "#build/fetch";
import { defineUseFetchAddon, useRequestFetch } from "nuxt/app";
import type { UseFetchAddon } from "nuxt/app";
import { toValue } from "vue";
import type { MaybeRefOrGetter } from "vue";

type ParamsSource = MaybeRefOrGetter<{
  readonly [N in keyof EndpointRouterParams]: MaybeRefOrGetter<EndpointRouterParams[N]>;
}>;

/**
 * The options {@link endpointClient} adds to a `createUseFetch` composable.
 *
 * @example
 * const options: EndpointClientOptions = { routerParams: { id: "web", number } };
 */
export interface EndpointClientOptions {
  /**
   * The values of the request path's params: each a value, a ref or a getter, or the whole record as a ref or a getter. A change refetches with the new values. The names are not checked against the path, and a missing one fails the request.
   */
  routerParams?: ParamsSource;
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
 * The endpoint client over Nuxt's `$fetch`, typed by the app's endpoints. During SSR, it calls the endpoints in-process without forwarding the request headers. In the browser, it fetches them over the network. Use {@link useRequestEndpointFetch} to forward the headers during SSR.
 *
 * @example
 * const issue = await $endpointFetch("/api/projects/:id/issues/:number", { routerParams: { id, number } });
 */
export const $endpointFetch: EndpointFetch<EndpointRoutes> = /* @__PURE__ */ clientOf($fetch);

/**
 * Returns the endpoint client over `useRequestFetch()`, typed by the app's endpoints. During SSR, it calls the endpoints in-process with the request headers and cookies forwarded. In the browser, it fetches them over the network. Call it where `useRequestFetch` can be called, such as a component setup, then use the client inside `useAsyncData`.
 *
 * @example
 * const api = useRequestEndpointFetch();
 * const { data } = await useAsyncData("me", () => api("/api/me"));
 */
export function useRequestEndpointFetch(): EndpointFetch<EndpointRoutes> {
  return clientOf(useRequestFetch());
}

const PARAMS = new WeakMap<object, ParamsSource | undefined>();

function resolveParams(source: ParamsSource | undefined): EndpointRouterParams | undefined {
  const params = toValue(source);
  if (!params) return undefined;
  const resolved: Record<string, EndpointRouterParams[string]> = {};
  for (const [name, value] of Object.entries(params)) {
    const unwrapped = toValue(value);
    if (unwrapped !== undefined) resolved[name] = unwrapped;
  }
  return resolved;
}

function paramsKey(params: EndpointRouterParams | undefined): Record<string, string> | null {
  if (!params) return null;
  return Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)]));
}

function isLocal(request: string, baseURL: unknown): boolean {
  const base = toValue(baseURL as MaybeRefOrGetter<string | undefined>);
  return request[0] === "/" && request[1] !== "/" && (!base || base[0] === "/");
}

/**
 * A `createUseFetch` add-on sending the composable's requests through the endpoint client. A route pattern is filled with `routerParams` as `createEndpointFetch` fills it, and the resolved `routerParams` are part of the key. During SSR, a local path is fetched in-process with the request headers forwarded, as `useFetch` does. A `$fetch` option is the instance the client builds on.
 *
 * Nuxt keeps typing the composable's paths and options, `routerParams` included as {@link EndpointClientOptions} types them.
 *
 * @example
 * export const useLazyEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient] });
 * const { data } = await useLazyEndpointFetch("/api/projects/:id", { routerParams: { id } });
 */
export const endpointClient: UseFetchAddon<EndpointClientOptions> =
  defineUseFetchAddon<EndpointClientOptions>({
    key: (options) => paramsKey(resolveParams(PARAMS.get(options))),
    setup(options) {
      const { routerParams, $fetch: instance } = options;
      PARAMS.set(options, routerParams);
      const send = (request: string, init: Record<string, unknown>) => {
        const base: FetchInstance =
          (instance as FetchInstance | undefined) ??
          (isLocal(request, init.baseURL) ? useRequestFetch() : $fetch);
        return clientOf(base)(
          request as never,
          { ...init, routerParams: resolveParams(routerParams) } as never,
        );
      };
      options.$fetch = send as unknown as typeof options.$fetch;
    },
  });

/**
 * The input schemas of the app's routes, by path, then by method (`ALL` for what every method shares). The Nuxt module fills it from the endpoints, and {@link useEndpointSchemas} returns one route of it.
 *
 * @example
 * type Body = EndpointSchemas["/api/issues"]["POST"]["body"]["application/json"];
 */
export interface EndpointSchemas {}

export { useEndpointSchemas } from "./schemas.ts";
