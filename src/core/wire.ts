import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { ErrorBody, EventHandlerRequest, HTTPResponse } from "h3";

import type { Serialize } from "./_internal/serialize.ts";

/**
 * How a client value reaches the server, by channel:
 *
 * - `json`: sent as ofetch sends a body, read back with `JSON.parse`.
 * - `query`: sent with ufo's `withQuery`, read back with h3's `getQuery`. Repeated keys become an array.
 * - `form-data`: appended to a `FormData` entry by entry, read back with h3's `parseFormData`. A repeated key becomes an array.
 * - `urlencoded`: appended to a `URLSearchParams` entry by entry, read back with h3's `parseURLEncodedBody`. A repeated key becomes an array, and a file cannot be sent.
 * - `headers`: sent as `new Headers(record)`, read back with lowercase names.
 * - `path`: each param stringified and percent-encoded into one segment, read back by h3's router. It is decoded only with the endpoint's `decodeParams`. `undefined` leaves an optional param out, and `null` is refused.
 *
 * @example
 * const channel: ClientChannel = "query";
 */
export type ClientChannel = "json" | "query" | "form-data" | "urlencoded" | "headers" | "path";

/**
 * The client values `TInput` accepts once sent on `TChannel` and parsed back by h3. `TInput` is a schema's INPUT type.
 *
 * @example
 * type Query = ClientInput<{ limit: string; tags?: string[] }, "query">;
 * const query: Query = { limit: 10, tags: ["a", "b"] };
 */
export type ClientInput<TInput, TChannel extends ClientChannel> = unknown extends TInput
  ? unknown
  : TChannel extends "json"
    ? ClientJSON<TInput>
    : TChannel extends "query"
      ? { [K in keyof TInput]: QueryValue<TInput[K]> }
      : TChannel extends "form-data"
        ? { [K in keyof TInput]: FormValue<TInput[K], Blob> }
        : TChannel extends "urlencoded"
          ? { [K in keyof TInput]: FormValue<TInput[K], never> }
          : TChannel extends "headers"
            ? {
                [K in keyof TInput]: K extends Lowercase<K & string>
                  ? HeaderValue<TInput[K]>
                  : never;
              }
            : { [K in keyof TInput]: PathValue<TInput[K]> };

/**
 * A `FormData` typed by its `TEntries`. A plain `FormData` is accepted too, unchecked.
 *
 * @example
 * const body: TypedFormData<{ file: Blob }> = new FormData();
 */
export interface TypedFormData<TEntries> extends FormData {
  readonly "~entries"?: TEntries;
}

/**
 * A `URLSearchParams` typed by its `TEntries`. A plain `URLSearchParams` is accepted too, unchecked.
 *
 * @example
 * const body: TypedSearchParams<{ q: string }> = new URLSearchParams({ q: "h3" });
 */
export interface TypedSearchParams<TEntries> extends URLSearchParams {
  readonly "~entries"?: TEntries;
}

/**
 * A response body as the client receives it, JSON-serialized. A `Response`, an h3 `HTTPResponse` (`html()`, `redirect()`, `noContent()`) or raw bytes give `unknown`. `undefined`, `null` and `void` give the empty text h3 sends.
 *
 * @example
 * type Body = ResponseWire<{ at: Date }>; // { at: string }
 * type Empty = ResponseWire<null>; // ""
 */
export type ResponseWire<T> = T extends
  | Response
  | HTTPResponse
  | ReadableStream
  | Blob
  | ArrayBuffer
  | ArrayBufferView
  ? unknown
  : T extends void | null
    ? ""
    : Serialize<T>;

/**
 * The JSON body of an h3 error response, as `HTTPError.toJSON` writes it.
 *
 * @example
 * const error: ErrorWire = { status: 415, statusText: "Unsupported Media Type", message: "Unsupported Media Type" };
 */
export type ErrorWire = { [K in keyof Omit<ErrorBody, "body">]: ErrorBody[K] };

/**
 * One issue of a failed validation as its `400` sends it: a Standard Schema issue in JSON, whose `path` holds property keys and `{ key }` segments.
 *
 * @example
 * const issue: IssueWire = { message: "Required", path: ["labels", 0] };
 */
export type IssueWire = Serialize<StandardSchemaV1.Issue>;

/**
 * The JSON body of the `400` a request part failing its schema gets, from an endpoint without `validate.onError`: {@link ErrorWire} with the issues in `data`.
 *
 * @example
 * const error: ValidationErrorWire = { status: 400, message: "Validation failed", data: { message: "Validation failed", issues: [{ message: "Required", path: ["title"] }] } };
 */
export type ValidationErrorWire = Omit<ErrorWire, "data"> & {
  data: { message: string; issues: IssueWire[] };
};

/**
 * The JSON body of the `400` a request body gets when it cannot be read as its media type, such as malformed JSON: {@link ErrorWire} without `data`.
 *
 * @example
 * const error: InvalidBodyErrorWire = { status: 400, statusText: "Bad Request", message: "Invalid JSON body" };
 */
export type InvalidBodyErrorWire = Omit<ErrorWire, "data"> & { data?: undefined };

/**
 * The JSON body of the `500` a throwing handler gets, as {@link ErrorWire} without a sure `message`. h3 sends `message`, and nitro's production error handler leaves it out.
 *
 * @example
 * const error: UnhandledErrorWire = { status: 500, unhandled: true };
 */
export type UnhandledErrorWire = Omit<ErrorWire, "message"> & { message?: string };

/**
 * The string-only query a stock client sends: the strings and string arrays of the query input. A coercing input is narrowed by its output, such as `${number}` for a number.
 *
 * @example
 * type Query = StringQuery<{ limit?: unknown }, { limit: number }>; // { limit?: `${number}` }
 */
export type StringQuery<TInput, TOutput> = unknown extends TInput
  ? EventHandlerRequest["query"]
  : StringQueryOf<ClientInput<TInput, "query">, TOutput>;

// #region internal

type PlainObject = { readonly [key: string]: unknown };

type ToJSON<TJSON> = { toJSON(key: string): TJSON };

type StringIn<T> = unknown extends T ? string : Extract<T, string>;

// Each union below sits in a resolving conditional, so editors list its members instead of naming its alias
type NumberOrBooleanOf<TString> = [TString] extends [unknown]
  ? | (`${number}` extends TString
        ? number
        : TString extends `${infer N extends number}`
          ? N
          : never)
    | ("true" extends TString ? true : never)
    | ("false" extends TString ? false : never)
  : never;

type Stringified<TString> = [TString] extends [unknown]
  ? | TString
    | NumberOrBooleanOf<TString>
    | (`${bigint}` extends TString
        ? bigint
        : TString extends `${infer B extends bigint}`
          ? B
          : never)
    | ("null" extends TString ? null : never)
  : never;

type ClientJSON<T> = unknown extends T ? unknown : JSONOrToJSON<JSONNode<T>>;

type JSONOrToJSON<TNode> = [TNode] extends [never] ? never : TNode | ToJSON<TNode>;

type JSONNode<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends readonly unknown[]
    ? { readonly [K in keyof T]: JSONElement<T[K]> }
    : T extends object
      ? HasMethods<T> extends true
        ? never
        : { [K in keyof T]: ClientJSON<T[K]> }
      : never;

type JSONElement<TElement> = [TElement] extends [unknown]
  ? Exclude<ClientJSON<TElement>, undefined> | (null extends TElement ? undefined : never)
  : never;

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
 * Any number of values, for an optional input that takes a scalar and an array. TS never assigns a `V[]` to the union of the empty, single and repeated tuples, so the scalar-or-array case needs its own member.
 */
type AnyLength<TScalar, V> = [TScalar] extends [never]
  ? never
  : [V] extends [never]
    ? never
    : readonly V[];

type QueryScalar<TString> = [TString] extends [unknown]
  ? | TString
    | NumberOrBooleanOf<TString>
    | ("" extends TString ? null : never)
    | (string extends TString ? PlainObject | ToJSON<unknown> : never)
  : never;

type QueryElement<TString> = [TString] extends [unknown]
  ? | TString
    | NumberOrBooleanOf<TString>
    | ("null" extends TString ? null : never)
    | ("undefined" extends TString ? undefined : never)
    | (string extends TString ? PlainObject | ToJSON<unknown> | readonly unknown[] : never)
  : never;

type QueryElementOf<T> = T extends readonly (infer E)[] ? QueryElement<StringIn<E>> : never;

type QueryValue<T> = unknown extends T
  ? unknown
  : | QueryScalar<Extract<T, string>>
    | ([Extract<T, string>] extends [never] ? never : readonly [QueryElement<Extract<T, string>>])
    | Repeated<T, QueryElementOf<T>>
    | (undefined extends T
        ? undefined | readonly [] | AnyLength<Extract<T, string>, QueryElementOf<T>>
        : never);

/** An entry value of a form body, `TFile` standing for a file schema: a `Blob` in a `FormData`, `never` in a `URLSearchParams`. */
type FormScalar<T, TFile> = [T] extends [unknown]
  ? | Stringified<Extract<T, string>>
    | (string extends Extract<T, string> ? PlainObject | ToJSON<unknown> : never)
    | (File extends T ? TFile : never)
  : never;

type FormElementOf<T, TFile> = T extends readonly (infer E)[]
  ? unknown extends E
    ? unknown
    : FormScalar<E, TFile>
  : never;

type FormValue<T, TFile> = unknown extends T
  ? unknown
  : | FormScalar<T, TFile>
    | ([FormScalar<T, TFile>] extends [never] ? never : readonly [FormScalar<T, TFile>])
    | Repeated<T, FormElementOf<T, TFile>>
    | (undefined extends T
        ? undefined | readonly [] | AnyLength<FormScalar<T, TFile>, FormElementOf<T, TFile>>
        : never);

type TextScalar<TString> = [TString] extends [unknown]
  ? | Stringified<TString>
    | ("undefined" extends TString ? undefined : never)
    | readonly [Exclude<Stringified<TString>, null>]
    | ("" extends TString ? readonly [] : never)
    | (string extends TString ? object : never)
  : never;

type PathValue<T> = [T] extends [unknown]
  ? Exclude<TextValue<T>, null | undefined> | (undefined extends T ? undefined : never)
  : never;

/**
 * A header value: `null` and `undefined` reach the server as the text `"null"` and `"undefined"`, so they stand for a schema's literal of that text only.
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

type StringQueryOf<TQuery, TOutput> = [TQuery] extends [unknown]
  ? {
      [K in keyof TQuery]: StringQueryValue<
        TQuery[K],
        K extends keyof TOutput ? TOutput[K] : unknown
      >;
    }
  : never;

type StringQueryValue<V, TOutput> = unknown extends V
  ? CoercedString<NonNullable<TOutput>>
  : Extract<V, string | undefined> | StringArray<Extract<V, readonly unknown[]>>;

type CoercedString<TOutput> = [TOutput] extends [number]
  ? `${number}`
  : [TOutput] extends [bigint]
    ? `${bigint}`
    : string;

type StringArray<TArray> = TArray extends readonly [] | readonly [unknown]
  ? never
  : TArray extends readonly [unknown, unknown, ...unknown[]]
    ? [StringElementOf<TArray>, StringElementOf<TArray>, ...StringElementOf<TArray>[]]
    : StringElementOf<TArray>[];

type StringElementOf<TArray> = Extract<TArray extends readonly (infer E)[] ? E : never, string>;

// #endregion
