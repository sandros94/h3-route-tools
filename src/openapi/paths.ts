import { encodeLiteral } from "h3-route-tools/rou3";

import { readRoute } from "../fetch/route-pattern.ts";
import type { RouteCapture, RoutePiece, RouteSegment } from "../fetch/route-pattern.ts";

/**
 * What a path template loses of a route param: `catch-all` spans several segments, `unnamed` is
 * named after the key h3 reads it from, `optional` may be absent and `pattern` constrains its
 * value.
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
 * it, and literal text is percent-encoded as rou3 matches it. A route whose optional syntax
 * expands into several routes is templated as its fullest one, a param the others lack reported
 * as `optional`. {@link toOpenAPIPaths} lists the template of each of those routes.
 *
 * @example
 * toOpenAPIPath("/files/**:path"); // { path: "/files/{path}", params: ["path"], losses: [{ kind: "catch-all", param: "path" }] }
 * toOpenAPIPath("/opt/:x?"); // { path: "/opt/{x}", params: ["x"], losses: [{ kind: "optional", param: "x" }] }
 */
export function toOpenAPIPath(route: string): OpenAPIPath {
  const { variants } = readRoute(route);
  const [segments = []] = variants;
  return templateOf(segments, {
    optional: (capture) =>
      capture.optional || variants.some((variant) => !captures(variant, capture.key)),
  });
}

/**
 * Converts a rou3 route into every OpenAPI path template the generator documents it at: one for
 * each route its optional syntax expands into (`:name?`, `:name*`, `{...}?`), fullest first, each
 * templated as {@link toOpenAPIPath} templates a route without optional syntax. Of two expansions
 * sharing a template, the first is kept, as rou3 matches it.
 *
 * @example
 * toOpenAPIPaths("/opt/:x?"); // [{ path: "/opt/{x}", params: ["x"], losses: [] }, { path: "/opt", params: [], losses: [] }]
 * toOpenAPIPaths("/issues/:id"); // [{ path: "/issues/{id}", params: ["id"], losses: [] }]
 */
export function toOpenAPIPaths(route: string): OpenAPIPath[] {
  return scanRoute(route).templates.map(({ path, params, losses }) => ({ path, params, losses }));
}

/**
 * A path template of a route, with the route it stands for: the route itself, or the expansion
 * of its optional syntax as rou3 adds it.
 *
 * @example
 * const [full, bare] = scanRoute("/opt/:x?").templates; // full.route: "/opt/:x", bare.route: "/opt"
 */
export interface RouteTemplate extends OpenAPIPath {
  readonly route: string;
}

/**
 * The path templates of a rou3 route, one for each route its optional syntax expands into
 * (`:name?`, `:name*`, `{...}?`), fullest first, as {@link toOpenAPIPath} templates them. Of two
 * expansions sharing a template, the first is kept, as rou3 matches it. `captures` lists the
 * params of every template.
 *
 * @example
 * scanRoute("/opt/:x?").templates.map(({ path }) => path); // ["/opt/{x}", "/opt"]
 */
export function scanRoute(route: string): {
  readonly templates: readonly RouteTemplate[];
  readonly captures: readonly string[];
} {
  const { variants, routes } = readRoute(route);
  const templates = new Map<string, RouteTemplate>();
  for (const [index, segments] of variants.entries()) {
    const template = templateOf(segments, { optional: (capture) => capture.optional });
    const key = templateKey(template.path);
    if (templates.has(key)) continue;
    templates.set(key, { ...template, route: variants.length === 1 ? route : routes[index]! });
  }
  const all = [...templates.values()];
  return { templates: all, captures: [...new Set(all.flatMap(({ params }) => params))] };
}

/**
 * A path template with its param names left out, the same for two templates of the same paths.
 *
 * @example
 * templateKey("/issues/{id}"); // "/issues/{}"
 */
export function templateKey(path: string): string {
  return path.replace(/\{[^}]*\}/g, "{}");
}

function templateOf(
  segments: readonly RouteSegment[],
  { optional }: { optional: (capture: RouteCapture) => boolean },
): OpenAPIPath {
  const params: string[] = [];
  const losses: RouteTemplateLoss[] = [];
  const template = (piece: RoutePiece): string => {
    if (piece.kind === "text") return encodeLiteral(piece.text);
    const param = piece.alias ?? piece.key;
    params.push(param);
    for (const kind of lossesOf(piece, { optional: optional(piece) })) losses.push({ kind, param });
    return `{${param}}`;
  };
  return {
    path: `/${segments.map((pieces) => pieces.map(template).join("")).join("/")}`,
    params,
    losses,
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
