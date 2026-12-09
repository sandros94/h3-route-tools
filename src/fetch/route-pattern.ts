import { routeNodeKeys } from "rou3";

const NAME = /^[A-Za-z_]\w*/;

/**
 * A capture of a route pattern, keyed as rou3 reads it: by its name, else by its position among the unnamed captures (`"0"`, `"1"`, ...). A bare `**` is also read as `_`, its `alias`.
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
 * A route pattern as rou3 adds it: the routes its optional syntax expands into, fullest first, each as its segments. `routes` holds, at the same index, a pattern matching the paths of each variant.
 *
 * @example
 * const parsed: ParsedRoute = parseRoute("/a/:x?"); // variants: "/a/:x", "/a"
 */
export interface ParsedRoute {
  readonly variants: readonly (readonly RouteSegment[])[];
  readonly routes: readonly string[];
}

/**
 * A path segment URL parsing resolves as a dot segment: `.` or `..`, any dot also written `%2e`. The second dot, when there is one, is its first group.
 *
 * @example
 * DOT_SEGMENT.test("%2E."); // true
 */
export const DOT_SEGMENT = /^(?:\.|%2e)(\.|%2e)?$/i;

/**
 * Reads a route pattern as rou3's `addRoute` does: resolves its dot segments, expands its groups and modifiers, and keys its captures. It throws rou3's error for a pattern rou3 rejects, and a `TypeError` for a pattern it reads into other nodes than the installed rou3 inserts.
 *
 * @example
 * parseRoute("/files/:id/**").variants; // [[text "files"], [capture "id"], [capture "0", alias "_"]]
 */
export function parseRoute(route: string): ParsedRoute {
  const addedKeys = new Set(routeNodeKeys(route));

  const path = /^[/{]/.test(route) ? route : `/${route}`;
  const tokens: Token[] = [];
  let unnamedCount = 0;

  for (let at = 0; at < path.length; at++) {
    const char = path[at]!;
    const previous = tokens.at(-1);
    const pendingParam =
      previous?.is === "param" && previous.modifier === undefined ? previous : undefined;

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

      if (previous?.is === "star" && previous.double) {
        unnamedCount--;
        tokens[tokens.length - 1] = { is: "rest", key };
      } else tokens.push({ is: "param", key });
    } else if (char === "(") {
      let closeIndex = path.length;
      for (let index = at, depth = 0; index < path.length; index++) {
        if (path[index] === "\\") index++;
        else if (path[index] === "(") depth++;
        else if (path[index] === ")" && --depth === 0) {
          closeIndex = index;
          break;
        }
      }

      const pattern = path.slice(at + 1, closeIndex);
      at = closeIndex;

      if (pattern === ".*" && path[at + 1] !== "*") {
        if (pendingParam && pendingParam.pattern === undefined) {
          tokens[tokens.length - 1] = { is: "star", key: pendingParam.key, double: false };
        } else tokens.push({ is: "star", key: unnamedCount++, double: false });
      } else if (pendingParam && pendingParam.pattern === undefined) {
        tokens[tokens.length - 1] = { ...pendingParam, pattern };
      } else tokens.push({ is: "group", key: unnamedCount++, pattern });
    } else if (pendingParam && (char === "?" || char === "+" || char === "*")) {
      tokens[tokens.length - 1] = { ...pendingParam, modifier: char };
    } else if (char === "*") {
      if (
        previous?.is === "star" &&
        !previous.double &&
        typeof previous.key === "number" &&
        path[at - 1] === "*"
      ) {
        tokens[tokens.length - 1] = { ...previous, double: true };
      } else tokens.push({ is: "star", key: unnamedCount++, double: false });
    } else tokens.push({ is: "text", text: char, escaped: false });
  }

  // `.` and `..` segments resolve as `new URL()` resolves them, before any group is expanded
  const [first = [], ...rest] = splitSegments(tokens);

  const kept = [first];
  let hasTrailingDot = false;
  for (const segment of rest) {
    const text = segment.every((token) => token.is === "text" && !token.escaped)
      ? segment.map((token) => (token as { text: string }).text).join("")
      : "";
    const dotMatch = DOT_SEGMENT.exec(text);

    if (dotMatch) {
      if (dotMatch[1] && (kept.length > 1 || first.length > 0)) kept.pop();
      hasTrailingDot = true;
      continue;
    }

    kept.push(segment);
    hasTrailingDot = false;
  }

  if (hasTrailingDot) kept.push([]);
  const resolved: Token[] = kept.flatMap((segment, index) =>
    index ? [{ is: "slash" } as const, ...segment] : segment,
  );

  // The routes of the `{...}` groups, each split into segments, trailing empty ones dropped, a `**` with more in its segment read as a `*`, then the routes of its `?`, `+` and `*` modifiers
  const tokenRoutes: Token[][][] = [];
  for (const groupRoute of expandGroups(resolved)) {
    const segments = splitSegments(
      groupRoute[0]?.is === "slash" ? groupRoute : [{ is: "slash" }, ...groupRoute],
    ).slice(1);
    while (segments.at(-1)?.length === 0) segments.pop();

    for (const [index, segment] of segments.entries()) {
      const [first, second] = segment;
      if (first?.is !== "star" || !first.double || second === undefined) continue;
      segments[index] =
        second.is === "param" && segment.length === 2
          ? [{ is: "rest", key: second.key, unnumbered: true }]
          : [{ ...first, double: false }, ...segment.slice(1)];
    }

    tokenRoutes.push(...expandModifiers(segments));
  }

  // Each segment read, its unnamed captures numbered over the pattern, a `**` taking a `:name` aside. A whole-segment catch-all may match no segment when it is a bare `**`, or a `*` ending the route
  const variants: RouteSegment[][] = [];
  for (const segments of tokenRoutes) {
    const numbering = { skipped: 0 };
    const toKey = (key: number | string) => ({
      key: String(typeof key === "number" ? key - numbering.skipped : key),
      named: typeof key === "string",
    });

    const variant: RouteSegment[] = [];
    for (const [index, tokens] of segments.entries()) {
      const [onlyToken] = tokens;

      if (tokens.length === 1 && onlyToken?.is === "star") {
        variant.push([
          {
            kind: "capture",
            ...toKey(onlyToken.key),
            ...(onlyToken.double && { alias: "_" as const }),
            multi: true,
            optional: onlyToken.double || index === segments.length - 1,
            segment: true,
          },
        ]);
        continue;
      }

      const pieces: RoutePiece[] = [];
      let text = "";
      const pushCapture = (piece: Omit<RouteCapture, "kind" | "segment">) => {
        if (text) pieces.push({ kind: "text", text });
        text = "";
        pieces.push({ kind: "capture", segment: tokens.length === 1, ...piece });
      };

      for (const token of tokens) {
        if (token.is === "text") text += token.text;
        else if (token.is === "rest") {
          if (token.unnumbered) numbering.skipped++;
          pushCapture({ key: token.key, named: true, multi: true, optional: false });
        } else if (token.is === "star") {
          pushCapture({ ...toKey(token.key), multi: true, optional: false });
        } else if (token.is === "group") {
          pushCapture({
            ...toKey(token.key),
            multi: false,
            optional: false,
            pattern: token.pattern,
          });
        } else if (token.is === "param") {
          pushCapture({
            key: token.key,
            named: true,
            multi: false,
            optional: token.modifier === "?",
            ...(token.pattern !== undefined && { pattern: token.pattern }),
          });
        }
      }

      if (text) pieces.push({ kind: "text", text });
      variant.push(pieces);
    }

    variants.push(variant);
  }

  // Each variant read at the nodes rou3 inserts it at, in the keys of its `routeNodeKeys`
  for (const variant of variants) {
    const keys = [""];
    const appendToKeys = (part: string) => {
      for (const [index, key] of keys.entries()) keys[index] = `${key}/${part}`;
    };

    for (const pieces of variant) {
      const [onlyPiece] = pieces;
      const multiIndex = pieces.findIndex((piece) => piece.kind === "capture" && piece.multi);

      if (pieces.every((piece) => piece.kind === "text")) {
        const text = pieces.map((piece) => (piece as { text: string }).text).join("");
        appendToKeys(encodeLiteral(text).replace(/[\\:(){}*]/g, "\\$&"));
      } else if (onlyPiece?.kind === "capture" && onlyPiece.segment) {
        appendToKeys(onlyPiece.multi ? "**" : ":");
      } else if (multiIndex < 0) appendToKeys(":");
      else if (multiIndex === 0) appendToKeys("**/:");
      else {
        // a `*` after text of its segment is also read within the segment
        const withinKeys = keys.map((key) => `${key}/:`);
        appendToKeys(multiIndex === pieces.length - 1 ? ":/**" : ":/**/:");
        keys.push(...withinKeys);
      }
    }

    const missingKey = keys
      .map((key) => {
        let paramIndex = 0;
        return key.replace(/(?<=\/):(?=\/|$)/g, () => `:_${paramIndex++}`) || "/";
      })
      .find((key) => !addedKeys.has(key));

    if (missingKey !== undefined) {
      throw new TypeError(`'${route}' is read at '${missingKey}', which rou3 does not add it at`);
    }
  }

  // The pattern of each route read, as rou3 reads it back
  const routes = tokenRoutes.map((segments) => {
    const patterns = segments.map((tokens) => {
      let pattern = "";
      let previous: Token | undefined;
      for (const token of tokens) {
        const isAfterBareParam =
          previous?.is === "param" && previous.pattern === undefined && !previous.modifier;

        if (token.is === "text") {
          pattern +=
            /[\\:(){}*?+.%]/.test(token.text) ||
            (isAfterBareParam && /[\w$\x80-￼]/.test(token.text))
              ? `\\${token.text}`
              : token.text;
        } else if (token.is === "rest") pattern += `**:${token.key}`;
        else if (token.is === "param") {
          pattern += `${isAfterBareParam ? "{}" : ""}:${token.key}${token.pattern === undefined ? "" : `(${token.pattern})`}${token.modifier ?? ""}`;
        } else if (token.is === "group")
          pattern += `${isAfterBareParam ? "{}" : ""}(${token.pattern})`;
        else if (token.is !== "star") continue;
        else if (typeof token.key === "string") pattern += `:${token.key}(.*)`;
        else if (tokens.length === 1) pattern += token.double ? "**" : "*";
        else
          pattern +=
            previous && previous.is !== "text" ? `${isAfterBareParam ? "{}" : ""}(.*)` : "*";

        previous = token;
      }

      return pattern;
    });
    return `/${patterns.join("/")}`;
  });

  return { variants, routes };
}

/**
 * Percent-encodes literal route text as rou3 keys it: the URL path percent-encode set as UTF-8 `%XX`, a lone surrogate as U+FFFD, a `%` kept.
 *
 * @example
 * encodeLiteral("café"); // "caf%C3%A9"
 */
export function encodeLiteral(text: string): string {
  return text.replace(/[\0- "#<>?^`{}\x7F-￼]+/g, (run) =>
    encodeURIComponent(run.replace(/[\uD800-\uDFFF]/gu, "�")),
  );
}

// #region internal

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

/** The routes of the `{...}` groups, the first group's text kept first. */
function expandGroups(tokens: readonly Token[]): (readonly Token[])[] {
  const openIndex = tokens.findIndex((token) => token.is === "open");
  if (openIndex < 0) return [tokens];

  const closeIndex = tokens.findIndex((token, index) => index > openIndex && token.is === "close");
  const before = tokens.slice(0, openIndex);
  const groupTokens = tokens.slice(openIndex + 1, closeIndex);
  const after = tokens.slice(closeIndex + 1);
  const isOptional = (tokens[closeIndex] as { optional: boolean }).optional;
  const [onlyToken] = groupTokens;
  const [segmentHead] = before.slice(before.findLastIndex((token) => token.is === "slash") + 1);

  // an optional lone param after text of its segment, ending it, is that param with a `?`
  if (
    isOptional &&
    groupTokens.length === 1 &&
    onlyToken?.is === "param" &&
    onlyToken.modifier === undefined &&
    !onlyToken.pattern?.includes(")") &&
    segmentHead !== undefined &&
    !(segmentHead.is === "star" && segmentHead.double) &&
    segmentHead.is !== "rest" &&
    (after.length === 0 || after[0]!.is === "slash")
  ) {
    return expandGroups([...before, { ...onlyToken, modifier: "?" } satisfies Token, ...after]);
  }

  const withGroup = expandGroups([...before, ...groupTokens, ...after]);

  return isOptional ? [...withGroup, ...expandGroups([...before, ...after])] : withGroup;
}

/** The routes of the `?`, `+` and `*` modifiers, the first param kept first. */
function expandModifiers(segments: readonly Token[][]): Token[][][] {
  for (const [index, segment] of segments.entries()) {
    const param = segment.at(-1);
    if (param?.is !== "param" || param.modifier === undefined) continue;

    const leading = segment.slice(0, -1);
    const before = segments.slice(0, index);
    const after = segments.slice(index + 1);
    const withoutParam = [...before, ...(leading.length > 0 ? [leading] : []), ...after];
    while (withoutParam.at(-1)?.length === 0) withoutParam.pop();

    if (param.modifier === "?") {
      // after a capture, the param is optional in place
      if (leading.some((token) => token.is !== "text")) continue;
      const { modifier: _, ...unmodified } = param;
      return [
        ...expandModifiers([...before, [...leading, unmodified], ...after]),
        ...expandModifiers(withoutParam),
      ];
    }

    const asRest = expandModifiers([...before, [{ is: "rest", key: param.key }], ...after]);

    return param.modifier === "+" ? asRest : [...asRest, ...expandModifiers(withoutParam)];
  }

  return [segments.map((segment) => [...segment])];
}

function splitSegments(tokens: readonly Token[]): Token[][] {
  const segments: Token[][] = [[]];
  for (const token of tokens) {
    if (token.is === "slash") segments.push([]);
    else segments.at(-1)!.push(token);
  }

  return segments;
}

// #endregion
