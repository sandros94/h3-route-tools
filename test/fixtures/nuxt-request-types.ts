// Copied from @nuxt/nitro-v3-server 4.7.0 (dist/request-types.d.mts), with `nitro/h3` imports
// pointed at `h3`. MIT License, Copyright (c) 2016-present Nuxt Team.
import type { EventHandlerRequest, H3Event } from "h3";

type RequestOf<THandler> = THandler extends (event: H3Event<infer Request>) => any
  ? Request
  : never;

type Equals<TLeft, TRight> =
  (<T>() => T extends TLeft ? 1 : 2) extends <T>() => T extends TRight ? 1 : 2 ? true : false;

type Shape<T> = [T] extends [never]
  ? never
  : unknown extends T
    ? never
    : T extends Iterable<any>
      ? never
      : T extends Record<string, any>
        ? T
        : never;

type BodyOf<TRequest> = TRequest extends { json: () => Promise<infer Body> }
  ? Shape<Body>
  : TRequest extends { body?: infer Body }
    ? Equals<Body, EventHandlerRequest["body"]> extends true
      ? never
      : Shape<NonNullable<Body>>
    : never;

export type RequestBodyOf<THandler> = BodyOf<RequestOf<THandler>>;

export type RequestQueryOf<THandler> = "query" extends keyof RequestOf<THandler>
  ? Equals<RequestOf<THandler>["query"], EventHandlerRequest["query"]> extends true
    ? never
    : Shape<NonNullable<RequestOf<THandler>["query"]>>
  : never;

export type ResponseBodyOf<THandler> = THandler extends (...args: any) => infer Result
  ? Awaited<Result> extends Response
    ? THandler extends { fetch: (...args: any) => Promise<{ json: () => Promise<infer Body> }> }
      ? Awaited<Body>
      : Awaited<Result>
    : Awaited<Result>
  : any;

export type RequestHeadersOf<THandler> = "headers" extends keyof RequestOf<THandler>
  ? Shape<NonNullable<RequestOf<THandler>["headers"]>>
  : never;
