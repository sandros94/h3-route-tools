import type { ErrorBody, EventHandlerRequest, HTTPResponse } from "h3";

import type { Serialize } from "./_internal/serialize.ts";

/**
 * How a client value reaches the server: the serializer on the client side and the stock h3
 * parser on the server side.
 *
 * - `json`: the body as ofetch sends it, read back by `JSON.parse`
 * - `query`: ufo `withQuery`, read back by h3 `getQuery` (repeated keys become an array)
 * - `form-data`: `FormData.append` per entry, read back by h3 `parseFormData`
 * - `urlencoded`: `new URLSearchParams(record)`, read back by h3 `parseURLEncodedBody`
 * - `headers`: `new Headers(record)`, read back as lowercase names
 * - `path`: `String()` of each param, percent-encoded into one path segment, read back by h3's
 *   router (decoded only with the endpoint's `decodeParams`), `undefined` leaving an optional
 *   param out and `null` refused
 *
 * @example
 * const channel: ClientChannel = "query";
 */
export type ClientChannel = "json" | "query" | "form-data" | "urlencoded" | "headers" | "path";

/**
 * Every client value whose serialization on `Channel`, parsed back by h3, is assignable to `I`
 * (a schema's INPUT type).
 *
 * @example
 * type Query = ClientInput<{ limit: string; tags?: string[] }, "query">;
 * const query: Query = { limit: 10, tags: ["a", "b"] };
 */
export type ClientInput<I, Channel extends ClientChannel> = unknown extends I
  ? unknown
  : Channel extends "json"
    ? ClientJson<I>
    : Channel extends "query"
      ? { [K in keyof I]: QueryValue<I[K]> }
      : Channel extends "form-data"
        ? { [K in keyof I]: FormValue<I[K]> }
        : Channel extends "headers"
          ? { [K in keyof I]: K extends Lowercase<K & string> ? HeaderValue<I[K]> : never }
          : Channel extends "path"
            ? { [K in keyof I]: PathValue<I[K]> }
            : { [K in keyof I]: TextValue<I[K]> };

/**
 * A `FormData` whose entries are described by `Entries`. A plain `FormData` is accepted too,
 * with unchecked contents.
 *
 * @example
 * const body: TypedFormData<{ file: Blob }> = new FormData();
 */
export interface TypedFormData<Entries> extends FormData {
  readonly "~entries"?: Entries;
}

/**
 * A `URLSearchParams` whose entries are described by `Entries`. A plain `URLSearchParams` is
 * accepted too, with unchecked contents.
 *
 * @example
 * const body: TypedSearchParams<{ q: string }> = new URLSearchParams({ q: "h3" });
 */
export interface TypedSearchParams<Entries> extends URLSearchParams {
  readonly "~entries"?: Entries;
}

/**
 * A response body as the client receives it: JSON-serialized, `unknown` for a `Response`, an h3
 * `HTTPResponse` (`html()`, `redirect()`, `noContent()`) and raw bytes (sent without a media type
 * types can read, which ofetch parses as JSON when it is JSON or absent), and the empty text h3
 * sends for `undefined`, `null` and `void`.
 *
 * @example
 * type Body = ResponseWire<{ at: Date }>; // { at: string }
 * type Empty = ResponseWire<null>; // ""
 */
export type ResponseWire<T> = T extends Response | HTTPResponse | RawBody
  ? unknown
  : T extends void | null
    ? ""
    : Serialize<T>;

/**
 * The JSON body of an error h3 answers with, as `HTTPError.toJSON` writes it.
 *
 * @example
 * const error: ErrorWire = { status: 415, statusText: "Unsupported Media Type", message: "Unsupported Media Type" };
 */
export type ErrorWire = { [K in keyof Omit<ErrorBody, "body">]: ErrorBody[K] };

type RawBody = ReadableStream | Blob | ArrayBuffer | ArrayBufferView;

type PlainObject = { readonly [key: string]: unknown };

type ToJSON<R> = { toJSON(key: string): R };

type StringIn<T> = unknown extends T ? string : Extract<T, string>;

type NumBool<S> =
  | (`${number}` extends S ? number : S extends `${infer N extends number}` ? N : never)
  | ("true" extends S ? true : never)
  | ("false" extends S ? false : never);

type Stringified<S> =
  | S
  | NumBool<S>
  | (`${bigint}` extends S ? bigint : S extends `${infer B extends bigint}` ? B : never)
  | ("null" extends S ? null : never);

type ClientJson<T> = unknown extends T ? unknown : JsonOrToJSON<JsonNode<T>>;

type JsonOrToJSON<N> = [N] extends [never] ? never : N | ToJSON<N>;

type JsonNode<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends readonly unknown[]
    ? { readonly [K in keyof T]: JsonElement<T[K]> }
    : T extends object
      ? HasMethods<T> extends true
        ? never
        : { [K in keyof T]: ClientJson<T[K]> }
      : never;

type JsonElement<E> = Exclude<ClientJson<E>, undefined> | (null extends E ? undefined : never);

type HasMethods<T> = [
  {
    [K in keyof T]-?: NonNullable<T[K]> extends (...args: never[]) => unknown ? K : never;
  }[keyof T],
] extends [never]
  ? false
  : true;

/** Two or more values: the only arrays that reach the server as arrays. */
type Repeated<T, V> = [V] extends [never]
  ? never
  : T extends readonly unknown[]
    ? readonly [V, V, ...V[]]
    : never;

/**
 * Any number of values, for an optional input that takes a scalar and an array. TS never assigns
 * a `V[]` to the union of the empty, single and repeated tuples, so the scalar-or-array case needs
 * its own member.
 */
type AnyLength<Scalar, V> = [Scalar] extends [never]
  ? never
  : [V] extends [never]
    ? never
    : readonly V[];

type QueryScalar<S> =
  | S
  | NumBool<S>
  | ("" extends S ? null : never)
  | (string extends S ? PlainObject | ToJSON<unknown> : never);

type QueryElement<S> =
  | S
  | NumBool<S>
  | ("null" extends S ? null : never)
  | ("undefined" extends S ? undefined : never)
  | (string extends S ? PlainObject | ToJSON<unknown> | readonly unknown[] : never);

type QueryElementOf<T> = T extends readonly (infer E)[] ? QueryElement<StringIn<E>> : never;

type QueryValue<T> = unknown extends T
  ? unknown
  : | QueryScalar<Extract<T, string>>
    | ([Extract<T, string>] extends [never] ? never : readonly [QueryElement<Extract<T, string>>])
    | Repeated<T, QueryElementOf<T>>
    | (undefined extends T
        ? undefined | readonly [] | AnyLength<Extract<T, string>, QueryElementOf<T>>
        : never);

type FormScalar<T> =
  | Stringified<Extract<T, string>>
  | (string extends Extract<T, string> ? PlainObject | ToJSON<unknown> : never)
  | (File extends T ? Blob : never);

type FormElementOf<T> = T extends readonly (infer E)[]
  ? unknown extends E
    ? unknown
    : FormScalar<E>
  : never;

type FormValue<T> = unknown extends T
  ? unknown
  : | FormScalar<T>
    | ([FormScalar<T>] extends [never] ? never : readonly [FormScalar<T>])
    | Repeated<T, FormElementOf<T>>
    | (undefined extends T
        ? undefined | readonly [] | AnyLength<FormScalar<T>, FormElementOf<T>>
        : never);

type TextScalar<S> =
  | Stringified<S>
  | ("undefined" extends S ? undefined : never)
  | readonly [Exclude<Stringified<S>, null>]
  | ("" extends S ? readonly [] : never)
  | (string extends S ? object : never);

type PathValue<T> =
  | Exclude<TextValue<T>, null | undefined>
  | (undefined extends T ? undefined : never);

/**
 * A header value: `null` and `undefined` reach the server as the text `"null"` and `"undefined"`,
 * so they stand for a schema's literal of that text only.
 */
type HeaderValue<T> = unknown extends T
  ? unknown
  : [Extract<T, string>] extends [never]
    ? never
    : | Exclude<TextScalar<Extract<T, string>>, null | undefined>
      | (string extends Extract<T, string>
          ? never
          : ("null" extends T ? null : never) | ("undefined" extends T ? undefined : never));

type TextValue<T> = unknown extends T
  ? unknown
  : [Extract<T, string>] extends [never]
    ? never
    : TextScalar<Extract<T, string>>;

/**
 * The string-only query a stock client reads: the strings and string arrays of the exact query
 * input, with a coercing input narrowed by its output (`${number}` for a number).
 *
 * @example
 * type Query = StringQuery<{ limit?: unknown }, { limit: number }>; // { limit?: `${number}` }
 */
export type StringQuery<I, O> = unknown extends I
  ? EventHandlerRequest["query"]
  : StringQueryOf<ClientInput<I, "query">, O>;

type StringQueryOf<Q, O> = {
  [K in keyof Q]: StringQueryValue<Q[K], K extends keyof O ? O[K] : unknown>;
};

type StringQueryValue<V, O> = unknown extends V
  ? CoercedString<NonNullable<O>>
  : Extract<V, string | undefined> | StringArray<Extract<V, readonly unknown[]>>;

type CoercedString<O> = [O] extends [number]
  ? `${number}`
  : [O] extends [bigint]
    ? `${bigint}`
    : string;

type StringArray<A> = A extends readonly [] | readonly [unknown]
  ? never
  : A extends readonly [unknown, unknown, ...unknown[]]
    ? [ArrayString<A>, ArrayString<A>, ...ArrayString<A>[]]
    : ArrayString<A>[];

type ArrayString<A> = Extract<A extends readonly (infer E)[] ? E : never, string>;
