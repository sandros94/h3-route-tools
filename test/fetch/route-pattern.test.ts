import * as rou3 from "rou3";
import { describe, expect, it } from "vitest";

import { encodeLiteral, parseRoute } from "../../src/fetch/route-pattern.ts";
import type { ParsedRoute, RoutePiece, RouteSegment } from "../../src/fetch/route-pattern.ts";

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

/** A value each capture regexp of the atoms matches, by its source. */
const SAMPLE_BY_REGEXP: Record<string, string> = { "\\d+": "7", "[a-z]+": "q" };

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

  it.each<[string, ParsedRoute]>([
    ["a/b", { variants: [[[toText("a")], [toText("b")]]], routes: ["/a/b"] }],
    ["/a/./b/../c", { variants: [[[toText("a")], [toText("c")]]], routes: ["/a/c"] }],
    ["/a/b/..", { variants: [[[toText("a")]]], routes: ["/a"] }],
    ["/..", { variants: [[]], routes: ["/"] }],
    [
      "/files/:id/**",
      {
        variants: [
          [
            [toText("files")],
            [
              {
                kind: "capture",
                key: "id",
                named: true,
                multi: false,
                optional: false,
                segment: true,
              },
            ],
            [
              {
                kind: "capture",
                key: "0",
                named: false,
                alias: "_",
                multi: true,
                optional: true,
                segment: true,
              },
            ],
          ],
        ],
        routes: ["/files/:id/**"],
      },
    ],
    [
      "/x/**:rest/y",
      {
        variants: [
          [
            [toText("x")],
            [
              {
                kind: "capture",
                key: "rest",
                named: true,
                multi: true,
                optional: false,
                segment: true,
              },
            ],
            [toText("y")],
          ],
        ],
        routes: ["/x/**:rest/y"],
      },
    ],
    [
      "/a/**.md",
      {
        variants: [
          [
            [toText("a")],
            [
              {
                kind: "capture",
                key: "0",
                named: false,
                multi: true,
                optional: false,
                segment: false,
              },
              toText(".md"),
            ],
          ],
        ],
        routes: ["/a/*\\.md"],
      },
    ],
    [
      "/blog/:id(\\d+){-:title}?",
      {
        variants: [
          [
            [toText("blog")],
            [
              {
                kind: "capture",
                key: "id",
                named: true,
                multi: false,
                optional: false,
                segment: false,
                pattern: "\\d+",
              },
              toText("-"),
              {
                kind: "capture",
                key: "title",
                named: true,
                multi: false,
                optional: false,
                segment: false,
              },
            ],
          ],
          [
            [toText("blog")],
            [
              {
                kind: "capture",
                key: "id",
                named: true,
                multi: false,
                optional: false,
                segment: true,
                pattern: "\\d+",
              },
            ],
          ],
        ],
        routes: ["/blog/:id(\\d+)-:title", "/blog/:id(\\d+)"],
      },
    ],
    [
      "/{:x}?(.*)",
      {
        variants: [
          [
            [
              {
                kind: "capture",
                key: "x",
                named: true,
                multi: false,
                optional: false,
                segment: false,
              },
              {
                kind: "capture",
                key: "0",
                named: false,
                multi: true,
                optional: false,
                segment: false,
              },
            ],
          ],
          [
            [
              {
                kind: "capture",
                key: "0",
                named: false,
                multi: true,
                optional: true,
                segment: true,
              },
            ],
          ],
        ],
        routes: ["/:x{}(.*)", "/*"],
      },
    ],
    [
      "/:x(a\\)b)/(\\d+)",
      {
        variants: [
          [
            [
              {
                kind: "capture",
                key: "x",
                named: true,
                multi: false,
                optional: false,
                segment: true,
                pattern: "a\\)b",
              },
            ],
            [
              {
                kind: "capture",
                key: "0",
                named: false,
                multi: false,
                optional: false,
                segment: true,
                pattern: "\\d+",
              },
            ],
          ],
        ],
        routes: ["/:x(a\\)b)/(\\d+)"],
      },
    ],
  ])("reads %s into its variants and the routes rou3 reads them back from", (pattern, parsed) => {
    expect(parseRoute(pattern)).toEqual(parsed);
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
    const keys = parseRoute(pattern).variants.map(toNodeKey);

    expect(new Set(keys)).toEqual(new Set(rou3.routeNodeKeys(pattern)));
  });

  it.each([...PATTERNS, ...IN_SEGMENT_STAR])(
    "reads the param keys of %s as rou3's regexp captures them",
    (pattern) => {
      const groupNames = [...rou3.routeToRegExp(pattern).source.matchAll(/\(\?<(\w+)>/g)].map(
        ([, name]) => name!.replace(/^_(\d+)$/, "$1"),
      );

      const paramKeys = parseRoute(pattern).variants.flatMap(getCaptureKeys);

      expect(new Set(paramKeys)).toEqual(new Set(groupNames));
    },
  );

  it.each([...PATTERNS, ...IN_SEGMENT_STAR, ...EXPANDED])(
    "records routes of %s that rou3 reads as the pattern",
    (pattern) => {
      const patternRegExp = rou3.routeToRegExp(pattern);

      const { routes } = parseRoute(pattern);
      const nodes = routes.flatMap((route) => rou3.routeNodeKeys(route));
      const routeRegExps = routes.map((route) => rou3.routeToRegExp(route));

      expect(new Set(nodes)).toEqual(new Set(rou3.routeNodeKeys(pattern)));
      expect(
        PATHS.filter((path) => routeRegExps.some((routeRegExp) => routeRegExp.test(path))),
      ).toEqual(PATHS.filter((path) => patternRegExp.test(path)));
    },
  );

  describe("on a generated corpus", () => {
    it("lands every variant on a node rou3 inserts, its fills matched under its own keys", () => {
      const disagreements: string[] = [];
      for (const pattern of generateCorpus()) {
        // an empty segment, which no lookup path keeps
        if (pattern.startsWith("//")) continue;

        let parsed: ParsedRoute;
        try {
          parsed = parseRoute(pattern);
        } catch (error) {
          try {
            rou3.addRoute(rou3.createRouter(), "", pattern);
            disagreements.push(`${pattern}: refused, rou3 adds it: ${(error as Error).message}`);
          } catch {}

          continue;
        }

        const nodes = new Set(rou3.routeNodeKeys(pattern));
        // rou3 inserts a `*` inside a segment as pieces, which `toNodeKey` does not read
        const hasSplitSegment = parsed.variants.some((segments) =>
          segments.some(
            (pieces) =>
              pieces.length > 1 && pieces.some((piece) => piece.kind === "capture" && piece.multi),
          ),
        );

        for (const key of hasSplitSegment ? [] : parsed.variants.map(toNodeKey)) {
          if (!nodes.has(key))
            disagreements.push(`${pattern}: a variant at node ${key}, not rou3's`);
        }

        const patternKeys = new Set(parsed.variants.flatMap(getCaptureKeys));
        const router = rou3.createRouter<true>();
        rou3.addRoute(router, "", pattern, true);

        for (const segments of parsed.variants) {
          // an empty segment, which no lookup path keeps
          if (segments.some((pieces) => pieces.length === 0)) continue;

          for (const skipOptional of [false, true]) {
            const path = fillVariant(segments, { skipOptional });
            const match = rou3.findRoute(router, "GET", path);

            if (!match) {
              disagreements.push(`${pattern}: ${path} matches no route`);
              continue;
            }

            // adjacent captures may split a fill otherwise, which the client refuses on read-back,
            // but under the keys of the pattern
            const namedParams = Object.entries(match.params ?? {}).filter(
              ([key, value]) => key !== "_" && value,
            );

            for (const [key] of namedParams) {
              if (!patternKeys.has(key))
                disagreements.push(`${pattern}: ${path} reads '${key}', no key of it`);
            }
          }
        }
      }

      expect(disagreements.slice(0, 20)).toEqual([]);
    });
  });
});

/** The rou3 node key of a variant: a multi-segment catch-all as `**`, other captures as `:_N`. */
function toNodeKey(segments: readonly RouteSegment[]): string {
  let paramIndex = 0;
  const key = segments
    .map((pieces) => {
      const [only] = pieces;

      if (pieces.length === 1 && only?.kind === "capture" && only.segment && only.multi) {
        return "**";
      }

      if (pieces.some((piece) => piece.kind === "capture")) return `:_${paramIndex++}`;

      const text = pieces.map((piece) => (piece.kind === "text" ? piece.text : "")).join("");

      return encodeLiteral(text).replace(/[\\:(){}*]/g, "\\$&");
    })
    .map((segment) => `/${segment}`)
    .join("");
  return key || "/";
}

function toText(text: string): RoutePiece {
  return { kind: "text", text };
}

function getCaptureKeys(segments: readonly RouteSegment[]): string[] {
  return segments.flat().flatMap((piece) => (piece.kind === "capture" ? [piece.key] : []));
}

/** Every pattern of one or two segments of up to two atoms. */
function* generateCorpus(): Generator<string> {
  for (const first of ATOMS) {
    yield `/${first}`;

    for (const second of ATOMS) {
      yield `/${first}${second}`;
      yield `/${first}/${second}`;
    }
  }
}

/** A path filling every capture of a variant, optional ones left out on request. */
function fillVariant(
  segments: readonly RouteSegment[],
  { skipOptional }: { skipOptional: boolean },
): string {
  const filledSegments: string[] = [];
  let captureIndex = 0;

  for (const pieces of segments) {
    let segment = "";
    let isDropped = false;
    for (const piece of pieces) {
      if (piece.kind === "text") {
        segment += encodeLiteral(piece.text);
        continue;
      }

      if (piece.optional && skipOptional) {
        if (piece.segment) isDropped = true;
        continue;
      }

      segment +=
        piece.pattern !== undefined
          ? (SAMPLE_BY_REGEXP[piece.pattern] ?? "7")
          : piece.multi
            ? `M${captureIndex}/N${captureIndex++}`
            : `V${captureIndex++}`;
    }

    if (!isDropped) filledSegments.push(segment);
  }

  return `/${filledSegments.join("/")}`;
}
