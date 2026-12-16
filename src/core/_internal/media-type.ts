import type { MediaType, MediaTypeSchemas } from "../endpoint.ts";
import { REFUSALS } from "./refusals.ts";
import type { Characters } from "./types.ts";

// RFC 9110 `type "/" subtype`, each a token
const MEDIA_TYPE_KEY = /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/;

/**
 * How a body of some media type is read for validation.
 *
 * @example
 * const kind: BodyKind = "form-data";
 */
export type BodyKind = "json" | "urlencoded" | "form-data" | "text";

/**
 * The media type keys whose body the client sends as JSON: `application/json`, a `+json` type, or the `application/*` range taking them.
 *
 * @example
 * const type: JSONMediaType = "application/merge-patch+json";
 */
export type JSONMediaType = "application/json" | `${string}+json` | "application/*";

/**
 * Whether `S` is an RFC 9110 token: one or more letters, digits or ``!#$%&'*+-.^_`|~``. A string that is not one literal, such as `string`, counts as one.
 *
 * @example
 * type Valid = IsToken<"merge-patch+json">; // true
 */
export type IsToken<S extends string> = string extends S
  ? true
  : S extends `${infer C}${infer Rest}`
    ? C extends TokenCharacter
      ? Rest extends ""
        ? true
        : IsToken<Rest>
      : false
    : false;

/**
 * The declared media type (or range) {@link matchMediaType} picks for `TMediaType`, a lowercase media type without parameters, `never` when none applies.
 *
 * @example
 * type Picked = MatchedMediaType<"application/*" | "text/csv", "application/json">; // "application/*"
 */
export type MatchedMediaType<TDeclared, TMediaType extends string> = TMediaType extends TDeclared
  ? TMediaType
  : TMediaType extends `${infer Type}/${string}`
    ? `${Type}/*` extends TDeclared
      ? `${Type}/*`
      : "*/*" extends TDeclared
        ? "*/*"
        : never
    : never;

/**
 * Picks the declared media type (or range) that applies to a media type, as h3's `requireContentType` returns it (lowercase, without parameters): an exact key first, then a `type/*` range, then the match-all range. Returns the matching key, or `undefined`.
 *
 * @example
 * matchMediaType(["application/*", "application/json"], { against: "application/json" }); // "application/json"
 */
export function matchMediaType(
  declared: readonly string[],
  { against: type }: { against: string },
): string | undefined {
  let bestMatch: { key: string; rank: number } | undefined;
  for (const key of declared) {
    const rank =
      key === type
        ? 3
        : key === "*/*"
          ? 1
          : key.endsWith("/*") && type.startsWith(key.slice(0, -1))
            ? 2
            : 0;
    if (rank > (bestMatch?.rank ?? 0)) bestMatch = { key, rank };
  }

  return bestMatch?.key;
}

/**
 * The declared media type whose schema validates a request without `Content-Type`: the one JSON falls under, else the first declared one.
 *
 * @example
 * resolveBodylessMediaType({ "multipart/form-data": Upload, "application/json": Issue }); // "application/json"
 */
export function resolveBodylessMediaType(
  body: MediaTypeSchemas | undefined,
): MediaType | undefined {
  if (!body) return undefined;
  const mediaTypes = Object.keys(body) as MediaType[];
  return (
    (matchMediaType(mediaTypes, { against: "application/json" }) as MediaType | undefined) ??
    mediaTypes[0]
  );
}

/**
 * The {@link BodyKind} of a parsed media type: JSON for `application/json` and `+json` types, the form kinds for the two form media types, text otherwise.
 *
 * @example
 * toBodyKind("application/merge-patch+json"); // "json"
 */
export function toBodyKind(type: string): BodyKind {
  if (type === "application/json" || type.endsWith("+json")) return "json";
  if (type === "multipart/form-data") return "form-data";
  if (type === "application/x-www-form-urlencoded") return "urlencoded";
  return "text";
}

/**
 * Whether a media type key of a body or response map is one the endpoint can match: a lowercase `type/subtype` of RFC 9110 token characters, without parameters or whitespace. A `*` type stands only in the match-all range, and a `*` subtype makes a `type/*` range. Any other `*` is a token character, matched literally.
 *
 * @example
 * isMediaTypeKey("application/*"); // true
 * isMediaTypeKey("application/json;charset=utf-8"); // false
 */
export function isMediaTypeKey(key: string): boolean {
  return (
    key === key.toLowerCase() &&
    MEDIA_TYPE_KEY.test(key) &&
    (key === "*/*" || !key.startsWith("*/"))
  );
}

/**
 * Why a key {@link isMediaTypeKey} refuses is not a media type, when it looks like one: it has parameters or whitespace, a `*` type outside the match-all range, uppercase letters, or characters outside the token grammar.
 *
 * @example
 * explainMediaTypeKey("application/json;charset=utf-8"); // "declare it without parameters or whitespace"
 */
export function explainMediaTypeKey(key: string): string | undefined {
  if (/[;\s]/.test(key)) return REFUSALS.mediaTypeParameters;
  if (key.startsWith("*/") && key !== "*/*") return REFUSALS.mediaTypeWildcard;
  if (key !== key.toLowerCase()) return REFUSALS.mediaTypeCase;
  if (key.includes("/")) return REFUSALS.mediaTypeToken;
  return undefined;
}

// #region internal

type TokenCharacter =
  Characters<"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&'*+-.^_`|~">;

// #endregion
