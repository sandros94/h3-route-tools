import type { MediaType, MediaTypeSchemas } from "../endpoint.ts";
import { REFUSALS } from "./refusals.ts";

/**
 * How a body of some media type is read for validation.
 *
 * @example
 * const kind: BodyKind = "form-data";
 */
export type BodyKind = "json" | "urlencoded" | "form-data" | "text";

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
 * Whether a media type key of a body or response map is one the endpoint can match: a lowercase `type/subtype` without parameters or whitespace, a `*` standing only for a whole subtype, as in `text/*`, or for both type and subtype.
 *
 * @example
 * isMediaTypeKey("application/*"); // true
 * isMediaTypeKey("application/json;charset=utf-8"); // false
 */
export function isMediaTypeKey(key: string): boolean {
  return (
    key === key.toLowerCase() &&
    /^[^\s/;]+\/[^\s/;]+$/.test(key) &&
    (!key.includes("*") || /^(?:\*|[^*]+)\/\*$/.test(key))
  );
}

/**
 * Why a key {@link isMediaTypeKey} refuses is not a media type, when it looks like one: it has parameters or whitespace, a `*` in the wrong place, or uppercase letters.
 *
 * @example
 * explainMediaTypeKey("application/json;charset=utf-8"); // "declare it without parameters or whitespace"
 */
export function explainMediaTypeKey(key: string): string | undefined {
  if (/[;\s]/.test(key)) return REFUSALS.mediaTypeParameters;
  if (key.includes("*")) return REFUSALS.mediaTypeWildcard;
  if (key !== key.toLowerCase()) return REFUSALS.mediaTypeCase;
  return undefined;
}
