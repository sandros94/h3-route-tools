import type { MethodName } from "h3-route-tools";
import type { EndpointFetch, EndpointRoutes, FetchInstance } from "h3-route-tools/fetch";
import type {
  AsyncData,
  AsyncDataOptions,
  KeysOf,
  NuxtError,
  PickFrom,
  UseFetchOptions,
} from "nuxt/app";
import type { MaybeRefOrGetter } from "vue";

declare const client: EndpointFetch<EndpointRoutes>;

type Args<P extends string, M extends MethodName> = Parameters<typeof client<P, M>>;

type Data<P extends string, M extends MethodName> = Awaited<ReturnType<typeof client<P, M>>>;

type Raw<P extends string, M extends MethodName, E extends boolean> = Awaited<
  ReturnType<typeof client.raw<P, M, "json", E>>
>;

type Bodies<R> = R extends { readonly _data?: infer D } ? D : never;

// A followed redirect fails with the error of its target, of any body
type ErrorData<P extends string, M extends MethodName> = [
  Extract<Raw<P, M, false>, { readonly redirected: true }>,
] extends [never]
  ? Bodies<Exclude<Raw<P, M, true>, Raw<P, M, false>>> extends infer D
    ? [D] extends [never]
      ? unknown
      : D
    : never
  : unknown;

type Reactive<T> = {
  [K in keyof T]: K extends "routerParams"
    ? MaybeRefOrGetter<{ [N in keyof T[K]]: MaybeRefOrGetter<T[K][N]> }>
    : T[K] extends (...args: never[]) => unknown
      ? T[K]
      : MaybeRefOrGetter<T[K]>;
};

type Tail<T> = T extends [unknown, ...infer Rest] ? Rest : never;

type OptionArgs<Rest, Extra> = Rest extends [options: infer O]
  ? [options: Reactive<O> & Extra]
  : Rest extends [options?: infer O]
    ? [options?: Reactive<NonNullable<O>> & Extra]
    : never;

type ComposableOptions<
  P extends string,
  M extends MethodName,
  DataT,
  PickKeys extends KeysOf<DataT>,
  DefaultT,
> = Omit<AsyncDataOptions<Data<P, M>, DataT, PickKeys, DefaultT>, "watch"> &
  Pick<UseFetchOptions<unknown>, "key" | "watch"> & { method?: M; $fetch?: FetchInstance };

/**
 * `useEndpointFetch` typed by the endpoint client: the path is a route pattern, which requires its
 * `routerParams` and refuses unknown ones, or a concrete path, also as a ref or a getter. `QUERY`
 * is accepted, and `error.value.data` is typed by the route's error responses. Options are the
 * endpoint client's call options, each a value, a ref or a getter, with Nuxt's `useFetch` data
 * options.
 *
 * @example
 * const { data, error } = await useEndpointFetch("/api/projects/:id", { routerParams: { id } });
 */
export interface EndpointUseFetch {
  <
    const P extends string,
    const M extends MethodName = "GET",
    DataT = Data<P, M>,
    PickKeys extends KeysOf<DataT> = KeysOf<DataT>,
    DefaultT = undefined,
  >(
    path: MaybeRefOrGetter<P extends Args<P, M>[0] ? P : Args<P, M>[0]>,
    ...options: OptionArgs<Tail<Args<P, M>>, ComposableOptions<P, M, DataT, PickKeys, DefaultT>>
  ): AsyncData<PickFrom<DataT, PickKeys> | DefaultT, NuxtError<ErrorData<P, M>> | undefined>;
}

/**
 * `useFetch` sending its requests through the endpoint client, typed as
 * {@link EndpointUseFetch}: a route pattern requires its `routerParams`, each a value, a ref
 * or a getter, and refetches when they change.
 *
 * @example
 * const { data } = await useEndpointFetch("/api/projects/:id/issues/:number", { routerParams: { id, number } });
 */
export declare const useEndpointFetch: EndpointUseFetch;
