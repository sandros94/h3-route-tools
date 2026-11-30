// Copied from @nuxt/nitro-v3-server 4.7.0 (dist/request-types.d.mts), with `nitro/h3` imports
// pointed at `h3`. MIT License, Copyright (c) 2016-present Nuxt Team.
import type { EventHandlerRequest, H3Event } from "h3";

type RequestOf<Handler> = Handler extends (event: H3Event<infer Request>) => any ? Request : never;

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type Shape<T> = [T] extends [never]
  ? never
  : unknown extends T
    ? never
    : T extends Iterable<any>
      ? never
      : T extends Record<string, any>
        ? T
        : never;

type BodyOf<Request> = Request extends { json: () => Promise<infer Body> }
  ? Shape<Body>
  : Request extends { body?: infer Body }
    ? Equals<Body, EventHandlerRequest["body"]> extends true
      ? never
      : Shape<NonNullable<Body>>
    : never;

export type RequestBodyOf<Handler> = BodyOf<RequestOf<Handler>>;

export type RequestQueryOf<Handler> = "query" extends keyof RequestOf<Handler>
  ? Equals<RequestOf<Handler>["query"], EventHandlerRequest["query"]> extends true
    ? never
    : Shape<NonNullable<RequestOf<Handler>["query"]>>
  : never;

export type ResponseBodyOf<Handler> = Handler extends (...args: any) => infer Result
  ? Awaited<Result> extends Response
    ? Handler extends { fetch: (...args: any) => Promise<{ json: () => Promise<infer Body> }> }
      ? Awaited<Body>
      : Awaited<Result>
    : Awaited<Result>
  : any;

export type RequestHeadersOf<Handler> = "headers" extends keyof RequestOf<Handler>
  ? Shape<NonNullable<RequestOf<Handler>["headers"]>>
  : never;
