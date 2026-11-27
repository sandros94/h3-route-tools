/**
 * One piece of a rou3 route pattern:
 *
 * - `text`: literal text, escapes resolved
 * - `param`: a `:name` or an unnamed `(regex)` capture, with its constraint and modifier
 * - `catch-all`: a `*`, `**`, `**:name` or `:name(.*)` capture of the rest of the path
 * - `group`: a `{...}` group, optional with a trailing `?`
 *
 * A capture's `key` is the one rou3 reads it into: its name, else its position among the unnamed
 * captures (`"0"`, `"1"`, ...).
 *
 * @example
 * const token: RouteToken = { kind: "param", key: "id", named: true, segment: true };
 */
export type RouteToken =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "param";
      readonly key: string;
      readonly named: boolean;
      readonly segment: boolean;
      readonly pattern?: string;
      readonly modifier?: "?" | "+" | "*";
    }
  | {
      readonly kind: "catch-all";
      readonly key: string;
      readonly named: boolean;
      readonly segment: boolean;
      readonly bare?: boolean;
    }
  | { readonly kind: "group"; readonly tokens: readonly RouteToken[]; readonly optional: boolean };

const NAME = /^[A-Za-z_]\w*/;

/**
 * Splits a rou3 route pattern into its pieces, numbering unnamed captures in pattern order as rou3
 * does. It reads a valid pattern as rou3 reads it, and leaves rejecting an invalid one to rou3.
 *
 * @example
 * tokenizeRoute("/files/:id/**"); // [text "/files/", param "id", text "/", catch-all "0"]
 */
export function tokenizeRoute(route: string): RouteToken[] {
  const counter = { next: 0 };
  return scan(route, { start: 0, end: route.length, counter });
}

function scan(
  route: string,
  { start, end, counter }: { start: number; end: number; counter: { next: number } },
): RouteToken[] {
  const tokens: RouteToken[] = [];
  const text = (char: string) => {
    const last = tokens.at(-1);
    if (last?.kind === "text") tokens[tokens.length - 1] = { kind: "text", text: last.text + char };
    else tokens.push({ kind: "text", text: char });
  };
  const atSegmentStart = (at: number) => at === 0 || route[at - 1] === "/";
  const atSegmentEnd = (at: number) => at >= end || route[at] === "/";
  for (let at = start; at < end;) {
    const char = route[at]!;
    if (char === "\\" && at + 1 < end) {
      text(route[at + 1]!);
      at += 2;
    } else if (char === "{") {
      const close = groupClose(route, { start: at, end });
      const optional = route[close + 1] === "?";
      tokens.push({
        kind: "group",
        tokens: scan(route, { start: at + 1, end: close, counter }),
        optional,
      });
      at = close + (optional ? 2 : 1);
    } else if (route.startsWith("**", at)) {
      const name = route[at + 2] === ":" ? NAME.exec(route.slice(at + 3))?.[0] : undefined;
      const after = at + 2 + (name ? name.length + 1 : 0);
      tokens.push({
        kind: "catch-all",
        key: name ?? String(counter.next++),
        named: name !== undefined,
        segment: atSegmentStart(at) && atSegmentEnd(after),
        ...(name === undefined && { bare: true }),
      });
      at = after;
    } else if (char === "*") {
      tokens.push({
        kind: "catch-all",
        key: String(counter.next++),
        named: false,
        segment: atSegmentStart(at) && atSegmentEnd(at + 1),
      });
      at += 1;
    } else if (char === "(") {
      const close = parenClose(route, { start: at, end });
      const pattern = route.slice(at + 1, close);
      const key = String(counter.next++);
      const segment = atSegmentStart(at) && atSegmentEnd(close + 1);
      tokens.push(
        pattern === ".*"
          ? { kind: "catch-all", key, named: false, segment }
          : { kind: "param", key, named: false, segment, pattern },
      );
      at = close + 1;
    } else if (char === ":" && NAME.test(route.slice(at + 1))) {
      const name = NAME.exec(route.slice(at + 1))![0];
      const from = at;
      at += 1 + name.length;
      let pattern: string | undefined;
      if (route[at] === "(") {
        const close = parenClose(route, { start: at, end });
        pattern = route.slice(at + 1, close);
        at = close + 1;
      }
      const modifier = route[at];
      const modified = modifier === "?" || modifier === "+" || modifier === "*";
      if (modified) at += 1;
      const segment = atSegmentStart(from) && atSegmentEnd(at);
      tokens.push(
        pattern === ".*"
          ? { kind: "catch-all", key: name, named: true, segment }
          : {
              kind: "param",
              key: name,
              named: true,
              segment,
              ...(pattern !== undefined && { pattern }),
              ...(modified && { modifier: modifier as "?" | "+" | "*" }),
            },
      );
    } else {
      text(char);
      at += 1;
    }
  }
  return tokens;
}

function groupClose(route: string, { start, end }: { start: number; end: number }): number {
  let depth = 0;
  for (let at = start + 1; at < end; at++) {
    if (route[at] === "\\") at++;
    else if (route[at] === "(") depth++;
    else if (route[at] === ")" && depth > 0) depth--;
    else if (route[at] === "}" && depth === 0) return at;
  }
  return end;
}

function parenClose(route: string, { start, end }: { start: number; end: number }): number {
  let depth = 0;
  for (let at = start; at < end; at++) {
    if (route[at] === "\\") at++;
    else if (route[at] === "(") depth++;
    else if (route[at] === ")" && --depth === 0) return at;
  }
  return end;
}
