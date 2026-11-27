import { encodeLiteral } from "h3-route-tools/rou3";

import { readRoute } from "../fetch/route-pattern.ts";
import type { RouteCapture, RoutePiece, RouteSegment } from "../fetch/route-pattern.ts";

/**
 * What a path template loses of a route param: `catch-all` spans several segments, `unnamed` is
 * named after the key h3 reads it from, `optional` may be absent and `pattern` constrains its value.
 *
 * @example
 * const loss: RouteTemplateLoss = { kind: "catch-all", param: "path" };
 */
export interface RouteTemplateLoss {
  readonly kind: "catch-all" | "unnamed" | "optional" | "pattern";
  readonly param: string;
}

/**
 * A route as an OpenAPI path template: the template, its params in order and what the template
 * cannot express of the route.
 *
 * @example
 * const { path, params } = toOpenAPIPath("/issues/:id"); // "/issues/{id}", ["id"]
 */
export interface OpenAPIPath {
  readonly path: string;
  readonly params: readonly string[];
  readonly losses: readonly RouteTemplateLoss[];
}

/**
 * Converts a rou3 route into an OpenAPI path template. Unnamed captures are named after the keys
 * of `getRouterParams`: `_` for a bare `**`, else their position among the unnamed captures (`0`,
 * `1`...). A `{...}` group is documented as its text, a trailing `/` is dropped as rou3 ignores
 * it, and literal text is percent-encoded as rou3 matches it.
 *
 * @example
 * toOpenAPIPath("/files/**:path"); // { path: "/files/{path}", params: ["path"], losses: [{ kind: "catch-all", param: "path" }] }
 */
export function toOpenAPIPath(route: string): OpenAPIPath {
  const { literalBrace: _, optionalGroup: __, ...path } = scanRoute(route);
  return path;
}

/**
 * {@link toOpenAPIPath}, telling whether the route holds an escaped `{` or `}`, and an optional
 * `{...}?` group, which matches paths of several templates.
 *
 * @example
 * scanRoute("/a/\\{x\\}").literalBrace; // true
 */
export function scanRoute(
  route: string,
): OpenAPIPath & { readonly literalBrace: boolean; readonly optionalGroup: boolean } {
  const { variants, optionalGroup } = readRoute(route);
  const [segments = []] = variants;
  const params: string[] = [];
  const losses: RouteTemplateLoss[] = [];
  let literalBrace = false;
  const template = (piece: RoutePiece): string => {
    if (piece.kind === "text") {
      literalBrace ||= /[{}]/.test(piece.text);
      return encodeLiteral(piece.text);
    }
    const param = piece.alias ?? piece.key;
    params.push(param);
    const optional = piece.optional || variants.some((variant) => !captures(variant, piece.key));
    for (const kind of lossesOf(piece, { optional })) losses.push({ kind, param });
    return `{${param}}`;
  };
  return {
    path: `/${segments.map((pieces) => pieces.map(template).join("")).join("/")}`,
    params,
    losses,
    literalBrace,
    optionalGroup,
  };
}

function captures(segments: readonly RouteSegment[], key: string): boolean {
  return segments.some((pieces) =>
    pieces.some((piece) => piece.kind === "capture" && piece.key === key),
  );
}

function lossesOf(
  capture: RouteCapture,
  { optional }: { optional: boolean },
): RouteTemplateLoss["kind"][] {
  const kinds: RouteTemplateLoss["kind"][] = [];
  if (!capture.named && !capture.alias) kinds.push("unnamed");
  if (capture.multi) return [...kinds, "catch-all"];
  if (capture.pattern !== undefined) kinds.push("pattern");
  if (optional) kinds.push("optional");
  return kinds;
}
