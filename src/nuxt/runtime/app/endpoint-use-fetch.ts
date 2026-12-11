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
    const TPath extends string,
    const TMethod extends FetchMethodName = "GET",
    TData = ResponseData<TPath, TMethod>,
    TPickKeys extends KeysOf<TData> = KeysOf<TData>,
    TDefault = undefined,
    const THeaders = never,
  >(
    path: MaybeRefOrGetter<
      TPath extends ClientArgs<TPath, TMethod>[0] ? TPath : ClientArgs<TPath, TMethod>[0]
    >,
    ...options: OptionArgs<
      Tail<ClientArgs<TPath, TMethod, THeaders>>,
      ComposableOptions<TPath, TMethod, TData, TPickKeys, TDefault> & {
        headers?: MaybeRefOrGetter<THeaders | HeadersInit>;
      }
    >
  ): AsyncData<
    PickFrom<TData, TPickKeys> | TDefault,
    NuxtError<ErrorData<TPath, TMethod>> | undefined
  >;
}

/**
 * `useFetch` sending its requests through the endpoint client, typed as {@link EndpointUseFetch}. A route pattern requires its `routerParams`, each a value, a ref or a getter, and refetches when they change.
 *
 * @example
 * const { data } = await useEndpointFetch("/api/projects/:id/issues/:number", { routerParams: { id, number } });
 */
export declare const useEndpointFetch: EndpointUseFetch;

// #region internal

type ClientArgs<
  TPath extends string,
  TMethod extends FetchMethodName,
  THeaders = never,
> = Parameters<typeof endpointFetch<TPath, TMethod, "json", false, {}, THeaders>>;

type ResponseData<TPath extends string, TMethod extends FetchMethodName> = Awaited<
  ReturnType<typeof endpointFetch<TPath, TMethod>>
>;

type RawResponse<
  TPath extends string,
  TMethod extends FetchMethodName,
  TIgnoreResponseError extends boolean,
> = Awaited<ReturnType<typeof endpointFetch.raw<TPath, TMethod, "json", TIgnoreResponseError>>>;

type ResponseBodies<TResponses> = TResponses extends { readonly _data?: infer D } ? D : never;

// A followed redirect fails with the error of its target, of any body
type ErrorData<TPath extends string, TMethod extends FetchMethodName> = [
  Extract<RawResponse<TPath, TMethod, false>, { readonly redirected: true }>,
] extends [never]
  ? ResponseBodies<
      Exclude<RawResponse<TPath, TMethod, true>, RawResponse<TPath, TMethod, false>>
    > extends infer D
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

type OptionArgs<TRest, TExtra> = TRest extends [options: infer O]
  ? [options: ReactiveOptions<O> & TExtra]
  : TRest extends [options?: infer O]
    ? [options?: ReactiveOptions<NonNullable<O>> & TExtra]
    : never;

type ComposableOptions<
  TPath extends string,
  TMethod extends FetchMethodName,
  TData,
  TPickKeys extends KeysOf<TData>,
  TDefault,
> = Omit<AsyncDataOptions<ResponseData<TPath, TMethod>, TData, TPickKeys, TDefault>, "watch"> &
  Pick<UseFetchOptions<unknown>, "key" | "watch"> & { method?: TMethod; $fetch?: FetchInstance };

// #endregion
