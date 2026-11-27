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
});
