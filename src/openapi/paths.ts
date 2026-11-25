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

const NAME = /^[A-Za-z_]\w*/;

/**
 * Converts a rou3 route into an OpenAPI path template. Unnamed captures are named after the keys
 * of `getRouterParams`: `_` for `**`, `0`, `1`... for `*` and unnamed groups.
 *
 * @example
 * toOpenAPIPath("/files/**:path"); // { path: "/files/{path}", params: ["path"], losses: [{ kind: "catch-all", param: "path" }] }
 */
export function toOpenAPIPath(route: string): OpenAPIPath {
  const params: string[] = [];
  const losses: RouteTemplateLoss[] = [];
  let path = "";
  let unnamed = 0;
  const capture = (param: string, ...kinds: RouteTemplateLoss["kind"][]) => {
    params.push(param);
    for (const kind of kinds) losses.push({ kind, param });
    path += `{${param}}`;
  };
  for (let at = 0; at < route.length;) {
    const char = route[at]!;
    if (char === "\\" && at + 1 < route.length) {
      path += route[at + 1];
      at += 2;
    } else if (route.startsWith("**", at)) {
      const name = route[at + 2] === ":" ? NAME.exec(route.slice(at + 3))?.[0] : undefined;
      capture(name ?? "_", "catch-all");
      at += 2 + (name ? name.length + 1 : 0);
    } else if (char === "*") {
      capture(String(unnamed++), "unnamed");
      at += 1;
    } else if (char === "(") {
      const end = groupEnd(route, at);
      capture(String(unnamed++), "unnamed", "pattern");
      at = end;
    } else if (char === ":" && NAME.test(route.slice(at + 1))) {
      const name = NAME.exec(route.slice(at + 1))![0];
      at += 1 + name.length;
      const kinds: RouteTemplateLoss["kind"][] = [];
      if (route[at] === "(") {
        at = groupEnd(route, at);
        kinds.push("pattern");
      }
      const modifier = route[at];
      if (modifier === "?") kinds.push("optional");
      if (modifier === "+" || modifier === "*") kinds.push("catch-all");
      if (modifier === "?" || modifier === "+" || modifier === "*") at += 1;
      capture(name, ...kinds);
    } else {
      path += char;
      at += 1;
    }
  }
  return { path, params, losses };
}

function groupEnd(route: string, start: number): number {
  let depth = 0;
  for (let at = start; at < route.length; at++) {
    if (route[at] === "\\") at++;
    else if (route[at] === "(") depth++;
    else if (route[at] === ")" && --depth === 0) return at + 1;
  }
  return route.length;
}
