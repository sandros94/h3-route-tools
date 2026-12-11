import type { IsToken, MatchedMediaType } from "../_internal/media-type.ts";
import type { Characters } from "../_internal/types.ts";

/**
 * The content-type a call's headers set, under any spelling of its name, `never` when they set none.
 *
 * @example
 * type Sent = SentContentType<{ "Content-Type": "text/csv" }>; // "text/csv"
 */
export type SentContentType<THeaders> =
  SentHeaders<THeaders> extends infer TSent
    ? NameOf<keyof TSent, "content-type"> extends infer N extends keyof TSent
      ? [N] extends [never]
        ? never
        : TSent[N] extends infer V extends string
          ? V
          : never
      : never
    : never;

/**
 * What the types read from the headers a call passes: the names it sets, its content-type, and the refusals of {@link RefusedHeaders}, `{}` when there are none. Calls passing the same names, content-type and refusals read the same tuple.
 *
 * @example
 * type Read = ReadHeaders<{ "Content-Type": "text/csv" }>; // [names: "Content-Type", contentType: "text/csv", refused: {}]
 */
export type ReadHeaders<THeaders> = [SentHeaders<THeaders>] extends [never]
  ? [names: never, contentType: never, refused: {}]
  : [
        keyof SentHeaders<THeaders> & string,
        SentContentType<THeaders>,
        RefusedHeaders<THeaders>,
      ] extends [infer N, infer V, infer R]
    ? // Built from inferred types only, so TypeScript creates one tuple per distinct read, not one per call
      [names: N, contentType: V, refused: [keyof R] extends [never] ? {} : R]
    : never;

/** The header names of a {@link ReadHeaders} tuple. */
export type NamesOf<TRead> = TRead extends [infer N, unknown, unknown] ? N : never;

/** The content-type of a {@link ReadHeaders} tuple. */
export type ContentTypeOf<TRead> = TRead extends [unknown, infer V, unknown] ? V : never;

/** The refusals of a {@link ReadHeaders} tuple. */
export type RefusalsOf<TRead> = TRead extends [unknown, unknown, infer R] ? R : never;

/**
 * `TExpected`, a record keyed by lowercase header names, keyed instead by the names `TNames` the call's headers spell them with, as `Headers` reads a name in any case. A header the call sets under several spellings, which `Headers` joins into one value, is refused with a message.
 *
 * @example
 * type Expected = SpelledHeaders<{ "x-tenant": string }, "X-Tenant">; // { "X-Tenant": string }
 */
export type SpelledHeaders<TExpected, TNames> = {
  [K in keyof TExpected as string extends K ? K : NameOrSelf<TNames, K & string>]: [
    NameOf<TNames, K & string>,
  ] extends [never]
    ? TExpected[K]
    : IsUnion<NameOf<TNames, K & string>> extends true
      ? `'${K & string}' is set under several names, which Headers joins into one value`
      : TExpected[K];
};

/**
 * Refusals of a call's headers that the request cannot carry: a name that is no RFC 9110 token, which fetch's `Headers` throws a `TypeError` on, or a literal value holding a character outside an RFC 9110 field value, such as a NUL, a CR, an LF, another control character or one beyond Latin-1.
 *
 * @example
 * type Refused = RefusedHeaders<{ "x-note": "€" }>; // { "x-note": "'€' holds a character an HTTP field value cannot carry" }
 */
export type RefusedHeaders<THeaders> = {
  [
    K in keyof SentHeaders<THeaders> as K extends string
      ? IsToken<K> extends false
        ? K
        : SentHeaders<THeaders>[K] extends infer V extends string
          ? IsLiteral<V> extends true
            ? IsFieldValue<V> extends true
              ? never
              : K
            : never
          : never
      : never
  ]: IsToken<K & string> extends false
    ? `'${K & string}' is no header name fetch's Headers takes`
    : `'${SentHeaders<THeaders>[K] & string}' holds a character an HTTP field value cannot carry`;
};

/**
 * The content-type `V` a call sends a body declared as `K` under, when h3 reads a media type from it that the declared media types `TKeys` route to `K`, else why it is refused. With `TJSON`, the media type must also be one h3 reads as JSON, the client sending the body as JSON.
 *
 * @example
 * type Sent = CheckContentType<"Text/CSV; charset=utf-8", "text/*", "text/*">; // "Text/CSV; charset=utf-8"
 */
export type CheckContentType<V extends string, K, TKeys, TJSON extends boolean = false> =
  IsLiteral<V> extends false
    ? "a content-type the types cannot read: pass it as a literal"
    : IsFieldValue<V> extends false
      ? `'${V}' holds a character an HTTP field value cannot carry`
      : MediaTypeOf<V> extends infer M extends string
        ? M extends ""
          ? IsEmptyHeaderValue<V> extends true
            ? `'${V}' sets no media type, which the endpoint answers with a 415`
            : `'${V}' is not a media type, which h3 answers with a 422`
          : M extends `${infer Type}/${infer Subtype}`
            ? [IsToken<Type>, IsToken<Subtype>] extends [true, true]
              ? M extends `*/${string}` | `${string}/*`
                ? `'${V}' is a media range, which h3 answers with a 415`
                : MatchedMediaType<TKeys, M> extends infer R
                  ? [R] extends [never]
                    ? `'${V}' is not a media type the route declares`
                    : R extends K
                      ? TJSON extends true
                        ? M extends "application/json" | `${string}+json`
                          ? V
                          : `'${V}' is not a JSON media type, which the client sends this body as`
                        : V
                      : `'${V}' reaches the schema of '${R & string}'`
                  : never
              : `'${V}' is not a media type, which h3 answers with a 422`
            : `'${V}' is not a media type, which h3 answers with a 422`
        : never;

/**
 * Whether the trimmed `V` is empty: a content-type ofetch replaces with `application/json` for a body it sends as JSON.
 *
 * @example
 * type Empty = IsEmptyHeaderValue<" ">; // true
 */
export type IsEmptyHeaderValue<V extends string> = HTTPTrim<V> extends "" ? true : false;

/**
 * Whether the content-type `V`, as `Headers` reads it, is exactly `application/x-www-form-urlencoded`: the one ofetch sends a plain object as a form under.
 *
 * @example
 * type Form = IsURLEncodedForm<"application/x-www-form-urlencoded ">; // true
 */
export type IsURLEncodedForm<V extends string> =
  HTTPTrim<V> extends "application/x-www-form-urlencoded" ? true : false;

// #region internal

/** The literal headers record a call passes, `never` for a `Headers` instance, a list of entries or no headers. */
type SentHeaders<THeaders> = [THeaders] extends [never]
  ? never
  : THeaders extends Headers | readonly unknown[]
    ? never
    : THeaders;

/** The header names among `TNames` that `Headers` reads as `TName`, a lowercase name. */
type NameOf<TNames, TName extends string> = TNames extends string
  ? Lowercase<TNames> extends TName
    ? TNames
    : never
  : never;

type NameOrSelf<TNames, TName extends string> = [NameOf<TNames, TName>] extends [never]
  ? TName
  : NameOf<TNames, TName>;

type IsUnion<T, TAll = T> = T extends unknown ? ([TAll] extends [T] ? false : true) : never;

/** Whether a string type holds literals only, without a `${string}`, `${number}` or other pattern. */
type IsLiteral<S extends string> = true extends IsPattern<S> ? false : true;

type IsPattern<S extends string> = S extends unknown
  ? {} extends Record<S, 1>
    ? true
    : false
  : never;

/** The media type h3 reads from a content-type: the text before its parameters, trimmed and lowercase. */
type MediaTypeOf<V extends string> = Lowercase<
  Trim<V extends `${infer Head};${string}` ? Head : V>
>;

/** The characters `String.prototype.trim` strips that a header value can hold. */
type Whitespace = " " | "\t" | "\n" | "\r" | "\v" | "\f" | "\u00a0";

type Trim<S extends string> = S extends `${Whitespace}${infer Rest}`
  ? Trim<Rest>
  : S extends `${infer Rest}${Whitespace}`
    ? Trim<Rest>
    : S;

/** The HTTP whitespace `Headers` strips around a value. */
type HTTPWhitespace = " " | "\t" | "\n" | "\r";

type HTTPTrim<S extends string> = S extends `${HTTPWhitespace}${infer Rest}`
  ? HTTPTrim<Rest>
  : S extends `${infer Rest}${HTTPWhitespace}`
    ? HTTPTrim<Rest>
    : S;

/** Whether `V`, once `Headers` trims it, is an RFC 9110 field value: visible characters, spaces and tabs, and the bytes from `0x80`. */
type IsFieldValue<V extends string> = AllFieldCharacters<HTTPTrim<V>>;

// Eight characters a step, so a value of a few thousand characters stays within the recursion limit
type AllFieldCharacters<S extends string> =
  S extends `${infer A}${infer B}${infer C}${infer D}${infer E}${infer F}${infer G}${infer H}${infer Rest}`
    ? [A | B | C | D | E | F | G | H] extends [FieldCharacter]
      ? AllFieldCharacters<Rest>
      : false
    : S extends `${infer A}${infer Rest}`
      ? A extends FieldCharacter
        ? AllFieldCharacters<Rest>
        : false
      : true;

type FieldCharacter =
  | Characters<" \t!\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~">
  | Characters<"\u0080\u0081\u0082\u0083\u0084\u0085\u0086\u0087\u0088\u0089\u008a\u008b\u008c\u008d\u008e\u008f\u0090\u0091\u0092\u0093\u0094\u0095\u0096\u0097\u0098\u0099\u009a\u009b\u009c\u009d\u009e\u009f\u00a0\u00a1\u00a2\u00a3\u00a4\u00a5\u00a6\u00a7\u00a8\u00a9\u00aa\u00ab\u00ac\u00ad\u00ae\u00af\u00b0\u00b1\u00b2\u00b3\u00b4\u00b5\u00b6\u00b7\u00b8\u00b9\u00ba\u00bb\u00bc\u00bd\u00be\u00bf\u00c0\u00c1\u00c2\u00c3\u00c4\u00c5\u00c6\u00c7\u00c8\u00c9\u00ca\u00cb\u00cc\u00cd\u00ce\u00cf\u00d0\u00d1\u00d2\u00d3\u00d4\u00d5\u00d6\u00d7\u00d8\u00d9\u00da\u00db\u00dc\u00dd\u00de\u00df\u00e0\u00e1\u00e2\u00e3\u00e4\u00e5\u00e6\u00e7\u00e8\u00e9\u00ea\u00eb\u00ec\u00ed\u00ee\u00ef\u00f0\u00f1\u00f2\u00f3\u00f4\u00f5\u00f6\u00f7\u00f8\u00f9\u00fa\u00fb\u00fc\u00fd\u00fe\u00ff">;

// #endregion
