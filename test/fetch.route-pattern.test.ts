import * as rou3 from "rou3";
import { describe, expect, it } from "vitest";

import { encodeLiteral, parseRoute } from "../src/fetch/route-pattern.ts";
import type { RouteSegment } from "../src/fetch/route-pattern.ts";

const PATTERNS = [
  "/",
  "/a",
  "/a/",
  "a/b",
  "/users/:id",
  "/users/:id/posts/:postId",
  "/files/:name.:ext",
  "/a/:x?",
  "/a/:x+",
  "/a/:x*",
  "/v:version?",
  "/a/**",
  "/a/**:rest",
  "/a/*",
  "/**/:x/b",
  "/book{s}",
  "/grp{/:x}?/end",
  "/a{/b}?{/c}?",
  "{/:a}?/b",
  "/blog/:id(\\d+){-:title}?",
  "/a/:p(.*)",
  "/n/(\\d+)/:a",
  "/time/12\\:30",
  "/a/\\{x\\}/:id",
  "/café/:id",
  "/a b/:id",
  "/a/./b/../c",
];

/** Patterns rou3 also inserts as the pieces of a `*` inside a segment. */
const IN_SEGMENT_STAR = ["/img/file-*.png", "/a/pre*", "/x/*-:y?", "/a/**.md", "/a/*-{:x}?"];

/** Patterns whose expansions hold an escape, a dot segment or a `:name` before a `(.*)`. */
const EXPANDED = [
  "/time/12\\:30/:x?",
  "/a/\\{x\\}{/:id}?",
  "/.:x?",
  "/..:x?",
  "/%2e:x?",
  "/{:x}?(.*)",
];

/** Paths some of the patterns above match. */
const PATHS = [
  "/",
  "/a",
  "/a/b",
  "/a/b/c",
  "/a/%7Bx%7D",
  "/a/%7Bx%7D/1",
  "/time/12:30",
  "/time/12:30/v",
  "/.",
  "/..",
  "/.v",
  "/..v",
  "/%2e",
  "/v",
  "/v/w",
];

function nodeKey(segments: readonly RouteSegment[]): string {
  let params = 0;
  const key = segments
    .map((pieces) => {
      const [only] = pieces;
      if (pieces.length === 1 && only?.kind === "capture" && only.segment && only.multi) {
        return "**";
      }
      if (pieces.some((piece) => piece.kind === "capture")) return `:_${params++}`;
      const text = pieces.map((piece) => (piece.kind === "text" ? piece.text : "")).join("");
      return encodeLiteral(text).replace(/[\\:(){}*]/g, "\\$&");
    })
    .map((segment) => `/${segment}`)
    .join("");
  return key || "/";
}

describe("encodeLiteral", () => {
  it("encodes every char as rou3 keys a static segment of it", () => {
    const differing: string[] = [];
    for (let code = 0; code < 0xfffd; code++) {
      const char = String.fromCharCode(code);
      if (/[\t\n\r/]/.test(char)) continue;
      const [key] = rou3.routeNodeKeys(`/a\\${char}b`);
      const keyed = key!.slice(1).replace(/\\([\\:(){}*])/g, "$1");
      if (keyed !== encodeLiteral(`a${char}b`)) differing.push(char);
    }
    expect(differing).toEqual([]);
    expect(rou3.routeNodeKeys("/\\😀-\\\uD83D")).toEqual([`/${encodeLiteral("😀-\uD83D")}`]);
  });
});

describe("parseRoute", () => {
  it("throws rou3's error for a pattern rou3 rejects", () => {
    for (const pattern of ["/e/:id?x=:y", "/files/(2024", "/x/***", "/a/:x/:x"]) {
      let message = "";
      try {
        rou3.addRoute(rou3.createRouter(), "", pattern);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe("");
      expect(() => parseRoute(pattern)).toThrow(message);
    }
  });

  it("names the routes of a pattern as rou3 reads them back", () => {
    for (const pattern of [...PATTERNS, ...IN_SEGMENT_STAR, ...EXPANDED]) {
      const { routes, variants } = parseRoute(pattern);
      const nodes = new Set(rou3.routeNodeKeys(pattern));
      for (const [index, route] of routes.entries()) {
        for (const key of rou3.routeNodeKeys(route)) expect(nodes).toContain(key);
        expect(parseRoute(route).variants).toEqual([variants[index]]);
      }
    }
  });

  it.each(PATTERNS)("reads %s into the nodes rou3 inserts", (pattern) => {
    const keys = parseRoute(pattern).variants.map(nodeKey);
    expect(new Set(keys)).toEqual(new Set(rou3.routeNodeKeys(pattern)));
  });

  it.each([...PATTERNS, ...IN_SEGMENT_STAR])(
    "reads the param keys of %s as rou3's regexp captures them",
    (pattern) => {
      const groups = [...rou3.routeToRegExp(pattern).source.matchAll(/\(\?<(\w+)>/g)].map(
        ([, name]) => name!.replace(/^_(\d+)$/, "$1"),
      );
      const keys = parseRoute(pattern).variants.flatMap((segments) =>
        segments.flat().flatMap((piece) => (piece.kind === "capture" ? [piece.key] : [])),
      );
      expect(new Set(keys)).toEqual(new Set(groups));
    },
  );

  it.each([...PATTERNS, ...IN_SEGMENT_STAR, ...EXPANDED])(
    "records routes of %s that rou3 reads as the pattern",
    (pattern) => {
      const { routes } = parseRoute(pattern);
      const nodes = routes.flatMap((route) => rou3.routeNodeKeys(route));
      expect(new Set(nodes)).toEqual(new Set(rou3.routeNodeKeys(pattern)));
      const regexps = routes.map((route) => rou3.routeToRegExp(route));
      const matches = (path: string) => regexps.some((regexp) => regexp.test(path));
      const expected = rou3.routeToRegExp(pattern);
      expect(PATHS.filter(matches)).toEqual(PATHS.filter((path) => expected.test(path)));
    },
  );
});

/** The atoms of the generated patterns: literals, escapes, params, captures, catch-alls and groups. */
const ATOMS = [
  "a",
  "v1",
  "café",
  "a b",
  "x.y",
  "-",
  ".",
  "%2e",
  "",
  "\\:",
  "\\(",
  "\\{x\\}",
  "\\*",
  "c++",
  "😀",
  ":id",
  ":x",
  ":y",
  ":_0",
  ":id(\\d+)",
  ":x([a-z]+)",
  ":x?",
  ":y?",
  ":x+",
  ":x*",
  ":p(.*)",
  "(\\d+)",
  "(.*)",
  "*",
  "**",
  "**:rest",
  "{s}",
  "{s}?",
  "{:x}?",
  "{:y}?",
  "{-:x}?",
  "{(\\d+)}?",
  "{/a}?",
  "{/:x}?",
  "{/(\\d+)}?",
  "{/**}?",
];

/** Every pattern of one or two segments of up to two atoms. */
function* corpus(): Generator<string> {
  for (const a of ATOMS) {
    yield `/${a}`;
    for (const b of ATOMS) {
      yield `/${a}${b}`;
      yield `/${a}/${b}`;
    }
  }
}

const SAMPLE: Record<string, string> = { "\\d+": "7", "[a-z]+": "q" };

/** A path filling every capture of a variant, and the params it fills, optional ones left out on request. */
function fill(segments: readonly RouteSegment[], { skip }: { skip: boolean }) {
  const expected: Record<string, string> = {};
  const out: string[] = [];
  let n = 0;
  for (const pieces of segments) {
    let text = "";
    let dropped = false;
    for (const piece of pieces) {
      if (piece.kind === "text") {
        text += encodeLiteral(piece.text);
        continue;
      }
      if (piece.optional && skip) {
        if (piece.segment) dropped = true;
        continue;
      }
      const value =
        piece.pattern !== undefined
          ? (SAMPLE[piece.pattern] ?? "7")
          : piece.multi
            ? `M${n}/N${n++}`
            : `V${n++}`;
      expected[piece.key] = value;
      if (piece.alias) expected[piece.alias] = value;
      text += value;
    }
    if (!dropped) out.push(text);
  }
  return { path: `/${out.join("/")}`, expected };
}

describe("parseRoute on a generated corpus", () => {
  it("lands every variant on a node rou3 inserts, its fills matched under its own keys", () => {
    const disagreements: string[] = [];
    for (const pattern of corpus()) {
      // an empty segment, which no lookup path keeps
      if (pattern.startsWith("//")) continue;
      let reading: ReturnType<typeof parseRoute>;
      try {
        reading = parseRoute(pattern);
      } catch (error) {
        try {
          rou3.addRoute(rou3.createRouter(), "", pattern);
          disagreements.push(`${pattern}: refused, rou3 adds it: ${(error as Error).message}`);
        } catch {}
        continue;
      }
      const nodes = new Set(rou3.routeNodeKeys(pattern));
      // rou3 inserts a `*` inside a segment as pieces, which `nodeKey` does not read
      const split = reading.variants.some((segments) =>
        segments.some(
          (pieces) =>
            pieces.length > 1 && pieces.some((piece) => piece.kind === "capture" && piece.multi),
        ),
      );
      for (const key of split ? [] : reading.variants.map(nodeKey)) {
        if (!nodes.has(key)) disagreements.push(`${pattern}: a variant at node ${key}, not rou3's`);
      }
      const keys = new Set(
        reading.variants.flatMap((segments) =>
          segments.flat().flatMap((piece) => (piece.kind === "capture" ? [piece.key] : [])),
        ),
      );
      const router = rou3.createRouter<true>();
      rou3.addRoute(router, "", pattern, true);
      for (const segments of reading.variants) {
        // an empty segment, which no lookup path keeps
        if (segments.some((pieces) => pieces.length === 0)) continue;
        for (const skip of [false, true]) {
          const { path } = fill(segments, { skip });
          const match = rou3.findRoute(router, "GET", path);
          if (!match) {
            disagreements.push(`${pattern}: ${path} matches no route`);
            continue;
          }
          // adjacent captures may split a fill otherwise, which the client refuses on read-back,
          // but under the keys of the pattern
          const named = Object.entries(match.params ?? {}).filter(
            ([key, value]) => key !== "_" && value,
          );
          for (const [key] of named) {
            if (!keys.has(key))
              disagreements.push(`${pattern}: ${path} reads '${key}', no key of it`);
          }
        }
      }
    }
    expect(disagreements.slice(0, 20)).toEqual([]);
  });
});
