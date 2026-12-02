import type { MediaType, MediaTypeSchemas } from "../endpoint.ts";

/**
 * Parses a `Content-Type` header value down to its lowercase media type, without parameters.
 *
 * @example
 * parseMediaType("application/json; charset=utf-8"); // "application/json"
 */
export function parseMediaType(contentType: string | null | undefined): string | undefined {
  if (!contentType) return undefined;
  const semi = contentType.indexOf(";");
  const type = (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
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
  const type = parseMediaType(against);
  if (!type) return undefined;
  let best: { key: string; rank: number } | undefined;
  for (const key of declared) {
    const rank = specificity(parseMediaType(key) ?? "", { type });
    if (rank > (best?.rank ?? 0)) best = { key, rank };
  }
  return best?.key;
}

function specificity(range: string, { type }: { type: string }): number {
  if (range === type) return 3;
  if (range === "*/*") return 1;
  return range.endsWith("/*") && type.startsWith(range.slice(0, -1)) ? 2 : 0;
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
 * Why a key {@link isMediaTypeKey} refuses is not a media type, when it looks like one: it has parameters, or a `*` in the wrong place.
 *
 * @example
 * mediaTypeKeyHint("application/json;charset=utf-8"); // "declare it without parameters"
 */
export function mediaTypeKeyHint(key: string): string | undefined {
  if (key.includes(";")) return "declare it without parameters";
  if (key.includes("*")) return "`*` stands only for a whole subtype (type/*) or for both (*/*)";
  return undefined;
}

/**
 * How a body of some media type is read for validation.
 *
 * @example
 * const kind: BodyKind = "form-data";
 */
export type BodyKind = "json" | "urlencoded" | "form-data" | "text";

/**
 * The {@link BodyKind} of a parsed media type: JSON for `application/json` and `+json` types, the form kinds for the two form media types, text otherwise.
 *
 * @example
 * bodyKind("application/merge-patch+json"); // "json"
 */
export function bodyKind(type: string): BodyKind {
  if (type === "application/json" || type.endsWith("+json")) return "json";
  if (type === "multipart/form-data") return "form-data";
  if (type === "application/x-www-form-urlencoded") return "urlencoded";
  return "text";
}

/**
 * The declared media type whose schema validates a request without `Content-Type`: the one JSON falls under, else the first declared one.
 *
 * @example
 * bodylessMediaType({ "multipart/form-data": Upload, "application/json": Issue }); // "application/json"
 */
export function bodylessMediaType(body: MediaTypeSchemas | undefined): MediaType | undefined {
  if (!body) return undefined;
  const keys = Object.keys(body) as MediaType[];
  return (
    (matchMediaType(keys, { against: "application/json" }) as MediaType | undefined) ?? keys[0]
  );
}
