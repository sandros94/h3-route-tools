import {
  absolutePattern,
  checkConstraints,
  decodeEscapes,
  dotSegments,
  encodeEscapes,
  expandGroupDelimiters,
  expandModifiers,
  segmentKey,
  skipGroup,
  splitRoute,
  starGroups,
} from "h3-route-tools/rou3";
import type { Unnamed } from "h3-route-tools/rou3";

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
 * each as its segments, and whether an optional `{...}?` group is among the expansions.
 * `routes` holds, at the same index, a pattern matching the paths of each variant, param names
 * aside.
 *
 * @example
 * const reading: RouteReading = readRoute("/a/:x?"); // variants: "/a/:x", "/a"
 */
export interface RouteReading {
  readonly variants: readonly (readonly RouteSegment[])[];
  readonly routes: readonly string[];
}

const same: Unnamed = (index) => index;

/**
 * Reads a route pattern as rou3's `addRoute` does: resolves its dot segments, expands its groups
 * and modifiers, and keys its captures. It throws rou3's error for a pattern rou3 rejects while
 * reading it.
 *
 * @example
 * readRoute("/files/:id/**").variants; // [[text "files"], [capture "id"], [capture "0", alias "_"]]
 */
export function readRoute(route: string): RouteReading {
  const input = absolutePattern(route);
  checkConstraints(input);
  const [path, unnamed = same] = starGroups(dotSegments(input));
  const reading = { routes: [] as string[] };
  const variants = expand(path, { input, unnamed, reading });
  return { variants, routes: reading.routes };
}

interface Expansion {
  readonly input: string;
  readonly unnamed: Unnamed;
  readonly reading: { routes: string[] };
}

function expand(path: string, expansion: Expansion): RouteSegment[][] {
  const groups = expandGroupDelimiters(path, expansion.input);
  if (groups) {
    const [full, without] = groups;
    if (without === undefined) return expand(full!, expansion);
    const unnamed = /[*(]/.test(path)
      ? skipGroup(path, expansion.input, expansion.unnamed)
      : expansion.unnamed;
    return [...expand(full!, expansion), ...expand(without, { ...expansion, unnamed })];
  }
  const segments = splitRoute(encodeEscapes(path));
  const modified = expandModifiers(segments, expansion.input);
  if (modified) return modified.flatMap((variant) => expand(variant, expansion));
  const counter = { next: 0 };
  expansion.reading.routes.push(variantRoute(path));
  return [segments.map((segment) => readSegment(segment, expansion.unnamed, counter))];
}

/**
 * An expansion of a route as a pattern rou3 reads as that expansion. The U+FFFF `starGroups` puts
 * before a `*` it reads from a `(.*)` turns back into the group, kept apart from a `:name` before
 * it, which would name it. A dot segment gets escaped, since rou3 resolves a plain one away. The
 * placeholders of `encodeEscapes` turn back into escapes.
 */
function variantRoute(path: string): string {
  const stars = path.replace(/(:[A-Za-z_]\w*)?\uFFFF\*/g, (_, name?: string) =>
    name ? `{${name}}(.*)` : "(.*)",
  );
  return decodeEscapes(stars.replace(/(?<=\/)(?=(?:\.|%2e){1,2}(?:\/|$))/gi, "\\"), "\\");
}

const NAME = /^[A-Za-z_]\w*/;

function readSegment(segment: string, unnamed: Unnamed, counter: { next: number }): RouteSegment {
  const unnamedCapture = () => {
    const key = unnamed(counter.next++);
    return { key: String(key), named: typeof key === "string" };
  };
  if (segmentKey(segment) === 2) {
    const multi = { kind: "capture", multi: true, segment: true } as const;
    if (segment === "**") return [{ ...multi, ...unnamedCapture(), alias: "_", optional: true }];
    if (segment === "*") return [{ ...multi, ...unnamedCapture(), optional: true }];
    return [{ ...multi, key: segment.slice(3), named: true, optional: false }];
  }
  const pieces: RoutePiece[] = [];
  let text = "";
  const capture = (piece: Omit<RouteCapture, "kind" | "segment">) => {
    if (text) pieces.push({ kind: "text", text });
    text = "";
    pieces.push({ kind: "capture", segment: false, ...piece });
  };
  for (let at = 0; at < segment.length; at++) {
    const char = segment[at]!;
    if (char === "\uFFFF") continue;
    if (char === "\\") text += segment[++at] ?? "";
    else if (char === "\uFFFD") text += decodeEscapes(char + (segment[++at] ?? ""), "");
    else if (char === "*") capture({ ...unnamedCapture(), multi: true, optional: false });
    else if (char === "(") {
      const close = groupClose(segment, at);
      capture({
        ...unnamedCapture(),
        multi: false,
        optional: false,
        pattern: segment.slice(at + 1, close),
      });
      at = close;
    } else if (char === ":" && NAME.test(segment.slice(at + 1))) {
      const key = NAME.exec(segment.slice(at + 1))![0];
      at += key.length;
      let pattern: string | undefined;
      if (segment[at + 1] === "(") {
        const close = groupClose(segment, at + 1);
        pattern = segment.slice(at + 2, close);
        at = close;
      }
      const optional = segment[at + 1] === "?" && at + 2 === segment.length;
      if (optional) at++;
      capture({
        key,
        named: true,
        multi: false,
        optional,
        // `joinGroup`'s constraint of a `:name` before a group is a plain `:name`
        ...(pattern !== undefined && pattern !== "[^\\x2f]+?" && { pattern }),
      });
    } else text += char;
  }
  if (text) pieces.push({ kind: "text", text });
  const [only] = pieces;
  return pieces.length === 1 && only!.kind === "capture" ? [{ ...only!, segment: true }] : pieces;
}

function groupClose(segment: string, open: number): number {
  let depth = 0;
  for (let at = open; at < segment.length; at++) {
    if (segment[at] === "(") depth++;
    else if (segment[at] === ")" && --depth === 0) return at;
  }
  return segment.length;
}
