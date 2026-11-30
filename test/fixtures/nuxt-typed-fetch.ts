// The shape of `TypedFetch` from nuxt 4.7.0 (dist/app/types/fetch.d.ts), with the route-derived
// types reduced to their fallbacks. MIT License, Copyright (c) 2016-present Nuxt Team.
import type { FetchOptions, FetchRequest, FetchResponse } from "ofetch";

type ServerRouteMethod =
  | "get"
  | "head"
  | "patch"
  | "post"
  | "put"
  | "delete"
  | "connect"
  | "options"
  | "trace";
type AnyServerRouteMethod = ServerRouteMethod | Uppercase<ServerRouteMethod>;
type AnyFetchPath = `/${string}` | `${string}://${string}` | (string & {});
type AnyFetchRequest = AnyFetchPath | Exclude<FetchRequest, string>;
type TypedFetchRequest = `/api/${string}` | Exclude<FetchRequest, string>;
type EffectiveBaseURL<DefaultB extends string, B extends string> = string extends B ? DefaultB : B;
type TypedFetchOptions<_R, M extends AnyServerRouteMethod, B extends string> = Omit<
  FetchOptions,
  "method" | "baseURL"
> & { method?: M; baseURL?: B; _route?: _R };
type TypedServerResponse<_R, T, _M> = T;

export interface TypedFetch<DefaultT = unknown, DefaultB extends string = ""> {
  <
    T = DefaultT,
    R extends TypedFetchRequest = TypedFetchRequest,
    M extends AnyServerRouteMethod = "get",
    const B extends string = string,
    _R = R,
  >(
    request: R,
    opts?: TypedFetchOptions<_R, M, B>,
  ): Promise<TypedServerResponse<_R, T, M>>;
  <
    T = DefaultT,
    R extends AnyFetchRequest = AnyFetchRequest,
    M extends AnyServerRouteMethod = "get",
    const B extends string = string,
    _R = R,
  >(
    request: R,
    opts?: TypedFetchOptions<_R, M, B>,
  ): Promise<TypedServerResponse<_R, T, M>>;
  raw: {
    <
      T = DefaultT,
      R extends TypedFetchRequest = TypedFetchRequest,
      M extends AnyServerRouteMethod = "get",
      const B extends string = string,
      _R = R,
    >(
      request: R,
      opts?: TypedFetchOptions<_R, M, B>,
    ): Promise<FetchResponse<TypedServerResponse<_R, T, M>>>;
    <
      T = DefaultT,
      R extends AnyFetchRequest = AnyFetchRequest,
      M extends AnyServerRouteMethod = "get",
      const B extends string = string,
      _R = R,
    >(
      request: R,
      opts?: TypedFetchOptions<_R, M, B>,
    ): Promise<FetchResponse<TypedServerResponse<_R, T, M>>>;
  };
  create: <T = DefaultT, const B extends string = unknown extends T ? DefaultB : string>(
    defaults: Omit<FetchOptions, "baseURL"> & { baseURL?: B },
  ) => TypedFetch<T, EffectiveBaseURL<DefaultB, B>>;
}

/** What Nuxt's `useRequestFetch()` is typed as. */
export declare function useRequestFetch(): TypedFetch;
