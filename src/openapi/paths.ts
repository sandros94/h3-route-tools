import { encodeLiteral, parseRoute } from "../fetch/route-pattern.ts";
import type { RouteCapture, RouteSegment } from "../fetch/route-pattern.ts";

/**
 * What a path template loses of a route param: `catch-all` spans several segments, `unnamed` is named after the key h3 reads it from, `optional` may be absent and `pattern` constrains its value.
 *
 * @example
 * const loss: RouteTemplateLoss = { kind: "catch-all", param: "path" };
 */
export interface RouteTemplateLoss {
  readonly kind: "catch-all" | "unnamed" | "optional" | "pattern";
  readonly param: string;
}

/**
 * A route as an OpenAPI path template: the template, its params in order and what the template cannot express of the route.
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
 * A path template of a route, with the route it stands for: the route itself, or the expansion of its optional syntax as rou3 adds it.
 *
 * @example
 * const [full, bare] = scanRoute("/opt/:x?").templates; // full.route: "/opt/:x", bare.route: "/opt"
 */
export interface RouteTemplate extends OpenAPIPath {
  readonly route: string;
}

/**
 * Converts a rou3 route into an OpenAPI path template. Unnamed captures are named after the keys of `getRouterParams`: `_` for a bare `**`, else their position among the unnamed captures (`0`, `1`...). A `{...}` group is documented as its text, a trailing `/` is dropped as rou3 ignores it, and literal text is percent-encoded as rou3 matches it. A route whose optional syntax expands into several routes is templated as its fullest one, a param the others lack reported as `optional`. {@link toOpenAPIPaths} lists the template of each of those routes.
 *
 * @example
 * toOpenAPIPath("/files/**:path"); // { path: "/files/{path}", params: ["path"], losses: [{ kind: "catch-all", param: "path" }] }
 * toOpenAPIPath("/opt/:x?"); // { path: "/opt/{x}", params: ["x"], losses: [{ kind: "optional", param: "x" }] }
 */
export function toOpenAPIPath(route: string): OpenAPIPath {
  const { variants } = parseRoute(route);
  const [segments = []] = variants;
  return toPathTemplate(segments, {
    isOptional: (capture) =>
      capture.optional ||
      variants.some(
        (variant) =>
          !variant.flat().some((piece) => piece.kind === "capture" && piece.key === capture.key),
      ),
  });
}

/**
 * Converts a rou3 route into every OpenAPI path template the generator documents it at: one for each route its optional syntax expands into (`:name?`, `:name*`, `{...}?`), fullest first, each templated as {@link toOpenAPIPath} templates a route without optional syntax. Of two expansions sharing a template, the first is kept, as rou3 matches it.
 *
 * @example
 * toOpenAPIPaths("/opt/:x?"); // [{ path: "/opt/{x}", params: ["x"], losses: [] }, { path: "/opt", params: [], losses: [] }]
 * toOpenAPIPaths("/issues/:id"); // [{ path: "/issues/{id}", params: ["id"], losses: [] }]
 */
export function toOpenAPIPaths(route: string): OpenAPIPath[] {
  return scanRoute(route).templates.map(({ path, params, losses }) => ({ path, params, losses }));
}

/**
 * The path templates of a rou3 route, one for each route its optional syntax expands into (`:name?`, `:name*`, `{...}?`), fullest first, as {@link toOpenAPIPath} templates them. Of two expansions sharing a template, the first is kept, as rou3 matches it. `captures` lists the params of every template.
 *
 * @example
 * scanRoute("/opt/:x?").templates.map(({ path }) => path); // ["/opt/{x}", "/opt"]
 */
export function scanRoute(route: string): {
  readonly templates: readonly RouteTemplate[];
  readonly captures: readonly string[];
} {
  const { variants, routes } = parseRoute(route);

  const templatesByKey = new Map<string, RouteTemplate>();
  for (const [index, segments] of variants.entries()) {
    const template = toPathTemplate(segments, { isOptional: (capture) => capture.optional });
    const key = toTemplateKey(template.path);
    if (templatesByKey.has(key)) continue;
    templatesByKey.set(key, { ...template, route: variants.length === 1 ? route : routes[index]! });
  }

  const templates = [...templatesByKey.values()];

  return { templates, captures: [...new Set(templates.flatMap(({ params }) => params))] };
}

/**
 * A path template with its param names left out, the same for two templates of the same paths.
 *
 * @example
 * toTemplateKey("/issues/{id}"); // "/issues/{}"
 */
export function toTemplateKey(path: string): string {
  return path.replace(/\{[^}]*\}/g, "{}");
}

// #region internal

function toPathTemplate(
  segments: readonly RouteSegment[],
  { isOptional }: { isOptional: (capture: RouteCapture) => boolean },
): OpenAPIPath {
  const params: string[] = [];
  const losses: RouteTemplateLoss[] = [];
  const path = segments
    .map((pieces) =>
      pieces
        .map((piece) => {
          if (piece.kind === "text") return encodeLiteral(piece.text);
          const param = piece.alias ?? piece.key;
          params.push(param);
          if (!piece.named && !piece.alias) losses.push({ kind: "unnamed", param });

          if (piece.multi) losses.push({ kind: "catch-all", param });
          else {
            if (piece.pattern !== undefined) losses.push({ kind: "pattern", param });
            if (isOptional(piece)) losses.push({ kind: "optional", param });
          }

          return `{${param}}`;
        })
        .join(""),
    )
    .join("/");
  return { path: `/${path}`, params, losses };
}

// #endregion
