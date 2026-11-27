import { tokenizeRoute } from "../fetch/route-pattern.ts";
import type { RouteToken } from "../fetch/route-pattern.ts";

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
 * it, and an escaped `{` or `}` is percent-encoded.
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
 * scanRoute("/a/\\{x}").literalBrace; // true
 */
export function scanRoute(
  route: string,
): OpenAPIPath & { readonly literalBrace: boolean; readonly optionalGroup: boolean } {
  const params: string[] = [];
  const losses: RouteTemplateLoss[] = [];
  let literalBrace = false;
  let optionalGroup = false;
  const template = (tokens: readonly RouteToken[]): string =>
    tokens
      .map((token) => {
        if (token.kind === "text") {
          literalBrace ||= /[{}]/.test(token.text);
          return token.text.replace(/[{}]/g, encodeURIComponent);
        }
        if (token.kind === "group") {
          optionalGroup ||= token.optional;
          return template(token.tokens);
        }
        const param = token.kind === "catch-all" && token.bare ? "_" : token.key;
        params.push(param);
        for (const kind of lossesOf(token)) losses.push({ kind, param });
        return `{${param}}`;
      })
      .join("");
  const path = template(tokenizeRoute(route));
  return {
    path: path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path || "/",
    params,
    losses,
    literalBrace,
    optionalGroup,
  };
}

function lossesOf(
  token: Extract<RouteToken, { kind: "param" | "catch-all" }>,
): RouteTemplateLoss["kind"][] {
  const kinds: RouteTemplateLoss["kind"][] = [];
  if (!token.named && !(token.kind === "catch-all" && token.bare)) kinds.push("unnamed");
  if (token.kind === "catch-all") return [...kinds, "catch-all"];
  if (token.pattern !== undefined) kinds.push("pattern");
  if (token.modifier === "?") kinds.push("optional");
  if (token.modifier === "+" || token.modifier === "*") kinds.push("catch-all");
  return kinds;
}
