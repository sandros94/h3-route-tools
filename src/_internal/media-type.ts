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
 * Parses a `Content-Type` header value down to its lowercase media type, without parameters.
 *
 * @example
 * toMediaType("application/json; charset=utf-8"); // "application/json"
 */
export function toMediaType(contentType: string | null | undefined): string | undefined {
  if (!contentType) return undefined;
  const semicolon = contentType.indexOf(";");
  const type = (semicolon === -1 ? contentType : contentType.slice(0, semicolon))
    .trim()
    .toLowerCase();

  return type || undefined;
}

/**
 * Picks the declared media type (or range) that applies to an incoming `Content-Type`: an exact key first, then a `type/*` range, then the match-all range. Both sides are compared as h3's `requireContentType` compares them, without parameters and case-insensitively. Returns the key as declared, or `undefined`.
 *
 * @example
 * matchMediaType(["application/*", "application/json"], { against: "application/json" }); // "application/json"
 */
export function matchMediaType(
  declared: readonly string[],
  { against }: { against: string | null | undefined },
): string | undefined {
  const type = toMediaType(against);
  if (!type) return undefined;

  let bestMatch: { key: string; rank: number } | undefined;
  for (const key of declared) {
    const range = toMediaType(key) ?? "";
    const rank =
      range === type
        ? 3
        : range === "*/*"
          ? 1
          : range.endsWith("/*") && type.startsWith(range.slice(0, -1))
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
 * Whether a media type key of a body or response map is one the endpoint can match: `type/subtype` without parameters or whitespace, a `*` standing only for a whole subtype, as in `text/*`, or for both type and subtype.
 *
 * @example
 * isMediaTypeKey("application/*"); // true
 * isMediaTypeKey("application/json;charset=utf-8"); // false
 */
export function isMediaTypeKey(key: string): boolean {
  return /^[^\s/;]+\/[^\s/;]+$/.test(key) && (!key.includes("*") || /^(?:\*|[^*]+)\/\*$/.test(key));
}

/**
 * Why a key {@link isMediaTypeKey} refuses is not a media type, when it looks like one: it has parameters or whitespace, or a `*` in the wrong place.
 *
 * @example
 * explainMediaTypeKey("application/json;charset=utf-8"); // "declare it without parameters or whitespace"
 */
export function explainMediaTypeKey(key: string): string | undefined {
  if (/[;\s]/.test(key)) return REFUSALS.mediaTypeParameters;
  if (key.includes("*")) return REFUSALS.mediaTypeWildcard;
  return undefined;
}
