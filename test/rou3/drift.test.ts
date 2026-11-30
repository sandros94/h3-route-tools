import * as rou3 from "rou3";
import { describe, expect, it } from "vitest";

import { readRoute } from "../../src/fetch/route-pattern.ts";
import type { RouteSegment } from "../../src/fetch/route-pattern.ts";
import * as fork from "../../src/rou3/index.ts";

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

describe("the rou3 fork", () => {
  it.each([...PATTERNS, ...IN_SEGMENT_STAR])("compiles %s to rou3's regexp", (pattern) => {
    expect(fork.routeToRegExp(pattern).source).toBe(rou3.routeToRegExp(pattern).source);
  });

  it("compares routes as rou3 does", () => {
    for (const a of PATTERNS) {
      for (const b of ["/users/:name", "/a/:y", "/a/**", "/a/*", "/files/:base.:type"]) {
        expect(fork.compareRoutes(a, b)).toBe(rou3.compareRoutes(a, b));
      }
    }
  });

  it("rejects what rou3 rejects, with its message", () => {
    for (const pattern of ["/e/:id?x=:y", "/files/(2024", "/x/***", "/a/:x/:x"]) {
      expect(() => fork.routeToRegExp(pattern)).toThrow(
        (() => {
          try {
            rou3.routeToRegExp(pattern);
          } catch (error) {
            return (error as Error).message;
          }
          throw new Error(`rou3 accepts ${pattern}`);
        })(),
      );
    }
  });
});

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
      return fork.encodeLiteral(text).replace(/[\\:(){}*]/g, "\\$&");
    })
    .map((segment) => `/${segment}`)
    .join("");
  return key || "/";
}

describe("readRoute", () => {
  it.each(PATTERNS)("reads %s into the nodes rou3 inserts", (pattern) => {
    const keys = readRoute(pattern).variants.map(nodeKey);
    expect(new Set(keys)).toEqual(new Set(rou3.routeNodeKeys(pattern)));
  });

  it.each([...PATTERNS, ...IN_SEGMENT_STAR])(
    "reads the param keys of %s as rou3's regexp captures them",
    (pattern) => {
      const groups = [...rou3.routeToRegExp(pattern).source.matchAll(/\(\?<(\w+)>/g)].map(
        ([, name]) => name!.replace(/^_(\d+)$/, "$1"),
      );
      const keys = readRoute(pattern).variants.flatMap((segments) =>
        segments.flat().flatMap((piece) => (piece.kind === "capture" ? [piece.key] : [])),
      );
      expect(new Set(keys)).toEqual(new Set(groups));
    },
  );

  it.each([...PATTERNS, ...EXPANDED])(
    "records each variant of %s as a route rou3 inserts at that variant's node",
    (pattern) => {
      const { variants, routes } = readRoute(pattern);
      expect(routes).toHaveLength(variants.length);
      for (const [index, route] of routes.entries()) {
        expect(rou3.routeNodeKeys(route)).toContain(nodeKey(variants[index]!));
      }
    },
  );

  it.each([...PATTERNS, ...IN_SEGMENT_STAR, ...EXPANDED])(
    "records routes of %s that rou3 reads as the pattern",
    (pattern) => {
      const { routes } = readRoute(pattern);
      const nodes = routes.flatMap((route) => rou3.routeNodeKeys(route));
      expect(new Set(nodes)).toEqual(new Set(rou3.routeNodeKeys(pattern)));
      const regexps = routes.map((route) => rou3.routeToRegExp(route));
      const matches = (path: string) => regexps.some((regexp) => regexp.test(path));
      const expected = rou3.routeToRegExp(pattern);
      expect(PATHS.filter(matches)).toEqual(PATHS.filter((path) => expected.test(path)));
    },
  );
});
