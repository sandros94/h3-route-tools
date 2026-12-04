import type {
  EndpointFetch,
  EndpointRoutes,
  FetchInstance,
  FetchMethodName,
} from "h3-route-tools/fetch";
import type {
  AsyncData,
  AsyncDataOptions,
  KeysOf,
  NuxtError,
  PickFrom,
  UseFetchOptions,
} from "nuxt/app";
import type { MaybeRefOrGetter } from "vue";

declare const endpointFetch: EndpointFetch<EndpointRoutes>;

/**
 * `useEndpointFetch` typed by the endpoint client. The path is a route pattern, which requires its `routerParams` and refuses unknown ones, or a concrete path, also as a ref or a getter. `QUERY` is accepted, and `error.value.data` is typed by the route's error responses. The options are the endpoint client's call options, each a value, a ref or a getter, with Nuxt's `useFetch` data options.
 *
 * @example
 * const { data, error } = await useEndpointFetch("/api/projects/:id", { routerParams: { id } });
 */
export interface EndpointUseFetch {
  <
    const P extends string,
    const M extends FetchMethodName = "GET",
    DataT = ResponseData<P, M>,
    PickKeys extends KeysOf<DataT> = KeysOf<DataT>,
    DefaultT = undefined,
  >(
    path: MaybeRefOrGetter<P extends ClientArgs<P, M>[0] ? P : ClientArgs<P, M>[0]>,
    ...options: OptionArgs<
      Tail<ClientArgs<P, M>>,
      ComposableOptions<P, M, DataT, PickKeys, DefaultT>
    >
  ): AsyncData<PickFrom<DataT, PickKeys> | DefaultT, NuxtError<ErrorData<P, M>> | undefined>;
}

/**
 * `useFetch` sending its requests through the endpoint client, typed as {@link EndpointUseFetch}. A route pattern requires its `routerParams`, each a value, a ref or a getter, and refetches when they change.
 *
 * @example
 * const { data } = await useEndpointFetch("/api/projects/:id/issues/:number", { routerParams: { id, number } });
 */
export declare const useEndpointFetch: EndpointUseFetch;

// #region internal

type ClientArgs<P extends string, M extends FetchMethodName> = Parameters<
  typeof endpointFetch<P, M>
>;

type ResponseData<P extends string, M extends FetchMethodName> = Awaited<
  ReturnType<typeof endpointFetch<P, M>>
>;

type RawResponse<P extends string, M extends FetchMethodName, E extends boolean> = Awaited<
  ReturnType<typeof endpointFetch.raw<P, M, "json", E>>
>;

type ResponseBodies<R> = R extends { readonly _data?: infer D } ? D : never;

// A followed redirect fails with the error of its target, of any body
type ErrorData<P extends string, M extends FetchMethodName> = [
  Extract<RawResponse<P, M, false>, { readonly redirected: true }>,
] extends [never]
  ? ResponseBodies<Exclude<RawResponse<P, M, true>, RawResponse<P, M, false>>> extends infer D
    ? [D] extends [never]
      ? unknown
      : D
    : never
  : unknown;

type ReactiveOptions<T> = {
  [K in keyof T]: K extends "routerParams"
    ? MaybeRefOrGetter<{ [N in keyof T[K]]: MaybeRefOrGetter<T[K][N]> }>
    : T[K] extends (...args: never[]) => unknown
      ? T[K]
      : MaybeRefOrGetter<T[K]>;
};

type Tail<T> = T extends [unknown, ...infer Rest] ? Rest : never;

type OptionArgs<Rest, Extra> = Rest extends [options: infer O]
  ? [options: ReactiveOptions<O> & Extra]
  : Rest extends [options?: infer O]
    ? [options?: ReactiveOptions<NonNullable<O>> & Extra]
    : never;

type ComposableOptions<
  P extends string,
  M extends FetchMethodName,
  DataT,
  PickKeys extends KeysOf<DataT>,
  DefaultT,
> = Omit<AsyncDataOptions<ResponseData<P, M>, DataT, PickKeys, DefaultT>, "watch"> &
  Pick<UseFetchOptions<unknown>, "key" | "watch"> & { method?: M; $fetch?: FetchInstance };

// #endregion
