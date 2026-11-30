import { routeNodeKeys } from "rou3";

/**
 * A capture of a route pattern, keyed as rou3 reads it: by its name, else by its position among
 * the unnamed captures (`"0"`, `"1"`, ...). A bare `**` is also read as `_`, its `alias`.
 *
 * @example
 * const capture: RouteCapture = { kind: "capture", key: "id", named: true, multi: false, optional: false, segment: true };
 */
export interface RouteCapture {
  readonly kind: "capture";
  readonly key: string;
  readonly named: boolean;
  readonly alias?: "_";
  /** It spans several segments. */
  readonly multi: boolean;
  /** It may be left out of the path. */
  readonly optional: boolean;
  /** It is its whole segment. */
  readonly segment: boolean;
  /** Its regex constraint. */
  readonly pattern?: string;
}

/**
 * A piece of a route segment: literal text, escapes resolved, or a capture.
 *
 * @example
 * const piece: RoutePiece = { kind: "text", text: "café" };
 */
export type RoutePiece = { readonly kind: "text"; readonly text: string } | RouteCapture;

/**
 * A segment of a route, as its pieces.
 *
 * @example
 * const segment: RouteSegment = [{ kind: "text", text: "v" }];
 */
export type RouteSegment = readonly RoutePiece[];

/**
 * A route pattern as rou3 adds it: the routes its optional syntax expands into, fullest first,
 * each as its segments. `routes` holds, at the same index, a pattern matching the paths of each
 * variant.
 *
 * @example
 * const reading: RouteReading = readRoute("/a/:x?"); // variants: "/a/:x", "/a"
 */
export interface RouteReading {
  readonly variants: readonly (readonly RouteSegment[])[];
  readonly routes: readonly string[];
}

/**
 * Percent-encodes literal route text as rou3 keys it: the URL path percent-encode set as UTF-8
 * `%XX`, a lone surrogate as U+FFFD, a `%` kept.
 *
 * @example
 * encodeLiteral("café"); // "caf%C3%A9"
 */
export function encodeLiteral(text: string): string {
  return text.replace(/[\0- "#<>?^`{}\x7F-￼]+/g, (run) =>
    encodeURIComponent(run.replace(/[\uD800-\uDFFF]/gu, "�")),
  );
}

type Token =
  | { readonly is: "text"; readonly text: string; readonly escaped: boolean }
  | { readonly is: "slash" }
  | { readonly is: "open" }
  | { readonly is: "close"; readonly optional: boolean }
  /** `:name`, `:name(regex)`, with its `?`, `+` or `*`. */
  | {
      readonly is: "param";
      readonly key: string;
      readonly pattern?: string;
      readonly modifier?: string;
    }
  /** An unnamed `(regex)`, by its position among the unnamed captures of the pattern. */
  | { readonly is: "group"; readonly key: number; readonly pattern: string }
  /** A `*`, `(.*)` or `:name(.*)`, and a `**` (`double`). */
  | { readonly is: "star"; readonly key: number | string; readonly double: boolean }
  /** `**:name`, `unnumbered` where its `**` was numbered as an unnamed capture. */
  | { readonly is: "rest"; readonly key: string; readonly unnumbered?: true };

const NAME = /^[A-Za-z_]\w*/;
const DOT = /^(?:\.|%2e)(\.|%2e)?$/i;

/**
 * Reads a route pattern as rou3's `addRoute` does: resolves its dot segments, expands its groups
 * and modifiers, and keys its captures. It throws rou3's error for a pattern rou3 rejects, and a
 * `TypeError` for a pattern it reads into other nodes than the installed rou3 inserts.
 *
 * @example
 * readRoute("/files/:id/**").variants; // [[text "files"], [capture "id"], [capture "0", alias "_"]]
 */
export function readRoute(route: string): RouteReading {
  const nodes = new Set(routeNodeKeys(route));
  const tokens = resolveDots(tokenize(/^[/{]/.test(route) ? route : `/${route}`));
  const routes = expandGroups(tokens).flatMap((variant) => expandModifiers(segmentsOf(variant)));
  const variants = routes.map((segments) => {
    const numbering = { skipped: 0 };
    return segments.map((segment, index) =>
      readSegment(segment, { numbering, last: index === segments.length - 1 }),
    );
  });
  for (const variant of variants) {
    const missing = nodeKeys(variant).find((key) => !nodes.has(key));
    if (missing !== undefined) {
      throw new TypeError(`'${route}' is read at '${missing}', which rou3 does not add it at`);
    }
  }
  return { variants, routes: routes.map(patternOf) };
}

function tokenize(path: string): Token[] {
  const tokens: Token[] = [];
  let unnamed = 0;
  for (let at = 0; at < path.length; at++) {
    const char = path[at]!;
    const last = tokens.at(-1);
    const param = last?.is === "param" && last.modifier === undefined ? last : undefined;
    if (char === "\\") tokens.push({ is: "text", text: path[++at] ?? "", escaped: true });
    else if (char === "/") tokens.push({ is: "slash" });
    else if (char === "{") tokens.push({ is: "open" });
    else if (char === "}") {
      const optional = path[at + 1] === "?";
      if (optional) at++;
      tokens.push({ is: "close", optional });
    } else if (char === ":" && NAME.test(path.slice(at + 1))) {
      const key = NAME.exec(path.slice(at + 1))![0];
      at += key.length;
      if (last?.is === "star" && last.double) {
        unnamed--;
        tokens[tokens.length - 1] = { is: "rest", key };
      } else tokens.push({ is: "param", key });
    } else if (char === "(") {
      const close = groupClose(path, at);
      const pattern = path.slice(at + 1, close);
      at = close;
      if (pattern === ".*" && path[at + 1] !== "*") {
        if (param && param.pattern === undefined) {
          tokens[tokens.length - 1] = { is: "star", key: param.key, double: false };
        } else tokens.push({ is: "star", key: unnamed++, double: false });
      } else if (param && param.pattern === undefined) {
        tokens[tokens.length - 1] = { ...param, pattern };
      } else tokens.push({ is: "group", key: unnamed++, pattern });
    } else if (param && (char === "?" || char === "+" || char === "*")) {
      tokens[tokens.length - 1] = { ...param, modifier: char };
    } else if (char === "*") {
      if (
        last?.is === "star" &&
        !last.double &&
        typeof last.key === "number" &&
        path[at - 1] === "*"
      ) {
        tokens[tokens.length - 1] = { ...last, double: true };
      } else tokens.push({ is: "star", key: unnamed++, double: false });
    } else tokens.push({ is: "text", text: char, escaped: false });
  }
  return tokens;
}

function groupClose(path: string, open: number): number {
  let depth = 0;
  for (let at = open; at < path.length; at++) {
    if (path[at] === "\\") at++;
    else if (path[at] === "(") depth++;
    else if (path[at] === ")" && --depth === 0) return at;
  }
  return path.length;
}

function split(tokens: readonly Token[]): Token[][] {
  const segments: Token[][] = [[]];
  for (const token of tokens) {
    if (token.is === "slash") segments.push([]);
    else segments.at(-1)!.push(token);
  }
  return segments;
}

/** Resolves `.` and `..` segments as `new URL()` does, before any group is expanded. */
function resolveDots(tokens: readonly Token[]): Token[] {
  const [first = [], ...rest] = split(tokens);
  const out = [first];
  let dot = false;
  for (const segment of rest) {
    const text = segment.every((token) => token.is === "text" && !token.escaped)
      ? segment.map((token) => (token as { text: string }).text).join("")
      : "";
    const match = DOT.exec(text);
    if (match) {
      if (match[1] && (out.length > 1 || first.length > 0)) out.pop();
      dot = true;
      continue;
    }
    out.push(segment);
    dot = false;
  }
  if (dot) out.push([]);
  return out.flatMap((segment, index) =>
    index ? [{ is: "slash" } as const, ...segment] : segment,
  );
}

/** The routes of the `{...}` groups, the first group's text kept first. */
function expandGroups(tokens: readonly Token[]): (readonly Token[])[] {
  const open = tokens.findIndex((token) => token.is === "open");
  if (open < 0) return [tokens];
  const close = tokens.findIndex((token, index) => index > open && token.is === "close");
  const pre = tokens.slice(0, open);
  const body = tokens.slice(open + 1, close);
  const suf = tokens.slice(close + 1);
  const end = tokens[close] as { optional: boolean };
  const [only] = body;
  const [lead] = pre.slice(pre.findLastIndex((token) => token.is === "slash") + 1);
  // an optional lone param after text of its segment, ending it, is that param with a `?`
  if (
    end.optional &&
    body.length === 1 &&
    only?.is === "param" &&
    only.modifier === undefined &&
    !only.pattern?.includes(")") &&
    lead !== undefined &&
    !(lead.is === "star" && lead.double) &&
    lead.is !== "rest" &&
    (suf.length === 0 || suf[0]!.is === "slash")
  ) {
    return expandGroups([...pre, { ...only, modifier: "?" } satisfies Token, ...suf]);
  }
  const full = expandGroups([...pre, ...body, ...suf]);
  return end.optional ? [...full, ...expandGroups([...pre, ...suf])] : full;
}

/** The segments of a route without groups: trailing empty ones dropped, a `**` with more in its segment read as a `*`. */
function segmentsOf(tokens: readonly Token[]): Token[][] {
  const segments = split(tokens[0]?.is === "slash" ? tokens : [{ is: "slash" }, ...tokens]).slice(
    1,
  );
  while (segments.at(-1)?.length === 0) segments.pop();
  return segments.map((segment) => {
    const [first, second] = segment;
    if (first?.is !== "star" || !first.double || second === undefined) return segment;
    if (second.is === "param" && segment.length === 2) {
      return [{ is: "rest", key: second.key, unnumbered: true }];
    }
    return [{ ...first, double: false }, ...segment.slice(1)];
  });
}

/** The routes of the `?`, `+` and `*` modifiers, the first param kept first. */
function expandModifiers(segments: readonly Token[][]): Token[][][] {
  for (const [index, segment] of segments.entries()) {
    const last = segment.at(-1);
    if (last?.is !== "param" || last.modifier === undefined) continue;
    const text = segment.slice(0, -1);
    const pre = segments.slice(0, index);
    const suf = segments.slice(index + 1);
    const without = [...pre, ...(text.length > 0 ? [text] : []), ...suf];
    while (without.at(-1)?.length === 0) without.pop();
    if (last.modifier === "?") {
      // after a capture, the param is optional in place
      if (text.some((token) => token.is !== "text")) continue;
      const { modifier: _, ...param } = last;
      return [...expandModifiers([...pre, [...text, param], ...suf]), ...expandModifiers(without)];
    }
    const rest = expandModifiers([...pre, [{ is: "rest", key: last.key }], ...suf]);
    return last.modifier === "+" ? rest : [...rest, ...expandModifiers(without)];
  }
  return [segments.map((segment) => [...segment])];
}

/**
 * Reads a segment, numbering its unnamed captures over the pattern, a `**` taking a `:name` aside.
 * A whole-segment catch-all may match no segment when it is a bare `**`, or a `*` ending the route.
 */
function readSegment(
  tokens: readonly Token[],
  { numbering, last }: { numbering: { skipped: number }; last: boolean },
): RouteSegment {
  const keyOf = (key: number | string) => ({
    key: String(typeof key === "number" ? key - numbering.skipped : key),
    named: typeof key === "string",
  });
  const [only] = tokens;
  if (tokens.length === 1 && only?.is === "star") {
    return [
      {
        kind: "capture",
        ...keyOf(only.key),
        ...(only.double && { alias: "_" as const }),
        multi: true,
        optional: only.double || last,
        segment: true,
      },
    ];
  }
  const pieces: RoutePiece[] = [];
  let text = "";
  const capture = (piece: Omit<RouteCapture, "kind" | "segment">) => {
    if (text) pieces.push({ kind: "text", text });
    text = "";
    pieces.push({ kind: "capture", segment: tokens.length === 1, ...piece });
  };
  for (const token of tokens) {
    if (token.is === "text") text += token.text;
    else if (token.is === "rest") {
      if (token.unnumbered) numbering.skipped++;
      capture({ key: token.key, named: true, multi: true, optional: false });
    } else if (token.is === "star") {
      capture({ ...keyOf(token.key), multi: true, optional: false });
    } else if (token.is === "group") {
      capture({
        ...keyOf(token.key),
        multi: false,
        optional: false,
        pattern: token.pattern,
      });
    } else if (token.is === "param") {
      capture({
        key: token.key,
        named: true,
        multi: false,
        optional: token.modifier === "?",
        ...(token.pattern !== undefined && { pattern: token.pattern }),
      });
    }
  }
  if (text) pieces.push({ kind: "text", text });
  return pieces;
}

/** The pattern of a route read, as rou3 reads it back. */
function patternOf(segments: readonly Token[][]): string {
  const segment = (tokens: readonly Token[]): string => {
    let out = "";
    let last: Token | undefined;
    for (const token of tokens) {
      const bare = last?.is === "param" && last.pattern === undefined && !last.modifier;
      if (token.is === "text") {
        out +=
          /[\\:(){}*?+.%]/.test(token.text) || (bare && /[\w$\x80-￼]/.test(token.text))
            ? `\\${token.text}`
            : token.text;
      } else if (token.is === "rest") out += `**:${token.key}`;
      else if (token.is === "param") {
        out += `${bare ? "{}" : ""}:${token.key}${token.pattern === undefined ? "" : `(${token.pattern})`}${token.modifier ?? ""}`;
      } else if (token.is === "group") out += `${bare ? "{}" : ""}(${token.pattern})`;
      else if (token.is !== "star") continue;
      else if (typeof token.key === "string") out += `:${token.key}(.*)`;
      else if (tokens.length === 1) out += token.double ? "**" : "*";
      else out += last && last.is !== "text" ? `${bare ? "{}" : ""}(.*)` : "*";
      last = token;
    }
    return out;
  };
  return `/${segments.map(segment).join("/")}`;
}

/** The nodes rou3 inserts a route read at, in the keys of its `routeNodeKeys`. */
function nodeKeys(segments: readonly RouteSegment[]): string[] {
  const keys = [""];
  const push = (part: string) => {
    for (const [index, key] of keys.entries()) keys[index] = `${key}/${part}`;
  };
  for (const pieces of segments) {
    const [only] = pieces;
    const star = pieces.findIndex((piece) => piece.kind === "capture" && piece.multi);
    if (pieces.every((piece) => piece.kind === "text")) {
      const text = pieces.map((piece) => (piece as { text: string }).text).join("");
      push(encodeLiteral(text).replace(/[\\:(){}*]/g, "\\$&"));
    } else if (only?.kind === "capture" && only.segment) push(only.multi ? "**" : ":");
    else if (star < 0) push(":");
    else if (star === 0) push("**/:");
    else {
      // a `*` after text of its segment is also read within the segment
      const within = keys.map((key) => `${key}/:`);
      push(star === pieces.length - 1 ? ":/**" : ":/**/:");
      keys.push(...within);
    }
  }
  return keys.map((key) => {
    let params = 0;
    return key.replace(/(?<=\/):(?=\/|$)/g, () => `:_${params++}`) || "/";
  });
}
