import { describe, expect, it } from "vitest";

import { toOpenAPIPath, toOpenAPIPaths } from "../../../src/core/openapi/paths.ts";

describe("toOpenAPIPath", () => {
  it.each([
    ["/", "/", []],
    ["/issues", "/issues", []],
    ["/projects/:id/issues/:issueId", "/projects/{id}/issues/{issueId}", ["id", "issueId"]],
    ["/files/:name.:ext", "/files/{name}.{ext}", ["name", "ext"]],
  ])("templates %s as %s", (route, path, params) => {
    expect(toOpenAPIPath(route)).toEqual({ path, params, losses: [] });
  });

  it("names a catch-all after its own name", () => {
    expect(toOpenAPIPath("/files/**:path")).toEqual({
      path: "/files/{path}",
      params: ["path"],
      losses: [{ kind: "catch-all", param: "path" }],
    });
  });

  it("names unnamed captures after the keys h3 reads them from", () => {
    expect(toOpenAPIPath("/files/**")).toEqual({
      path: "/files/{_}",
      params: ["_"],
      losses: [{ kind: "catch-all", param: "_" }],
    });
    expect(toOpenAPIPath("/img/file-*.png")).toEqual({
      path: "/img/file-{0}.png",
      params: ["0"],
      losses: [
        { kind: "unnamed", param: "0" },
        { kind: "catch-all", param: "0" },
      ],
    });
  });

  it("numbers unnamed captures in pattern order, a bare catch-all included", () => {
    expect(toOpenAPIPath("/**/(\\d+)").params).toEqual(["_", "1"]);
    expect(toOpenAPIPath("/(\\d+)/*").params).toEqual(["0", "1"]);
  });

  it("documents a group as its text and a constraint holding parens or braces as one param", () => {
    expect(toOpenAPIPath("/book{s}/:id")).toEqual({
      path: "/books/{id}",
      params: ["id"],
      losses: [],
    });
    expect(toOpenAPIPath("/p/:id(a(?:b|c))/x").path).toBe("/p/{id}/x");
  });

  it("templates the fullest expansion of optional syntax, reporting the params it may lack", () => {
    expect(toOpenAPIPath("/grp{/:x}?")).toEqual({
      path: "/grp/{x}",
      params: ["x"],
      losses: [{ kind: "optional", param: "x" }],
    });
    expect(toOpenAPIPath("/book{s}?")).toEqual({ path: "/books", params: [], losses: [] });
    expect(toOpenAPIPath("/a/:id{/:x}?").losses).toEqual([{ kind: "optional", param: "x" }]);
  });

  it("drops a trailing slash, which rou3 ignores", () => {
    expect(toOpenAPIPath("/a/").path).toBe("/a");
    expect(toOpenAPIPath("/").path).toBe("/");
  });

  it("reports multi-segment, optional and constrained params", () => {
    expect(toOpenAPIPath("/a/:rest+").losses).toEqual([{ kind: "catch-all", param: "rest" }]);
    expect(toOpenAPIPath("/a/:rest*").losses).toEqual([{ kind: "catch-all", param: "rest" }]);
    expect(toOpenAPIPath("/a/:id?")).toEqual({
      path: "/a/{id}",
      params: ["id"],
      losses: [{ kind: "optional", param: "id" }],
    });
    expect(toOpenAPIPath("/a/:id(\\d+)")).toEqual({
      path: "/a/{id}",
      params: ["id"],
      losses: [{ kind: "pattern", param: "id" }],
    });
  });

  it("reads a `**` followed by more of its segment as a `*`, as rou3 does", () => {
    expect(toOpenAPIPath("/a/**.md")).toEqual({
      path: "/a/{0}.md",
      params: ["0"],
      losses: [
        { kind: "unnamed", param: "0" },
        { kind: "catch-all", param: "0" },
      ],
    });
  });

  it("percent-encodes literal text as rou3 matches it, as a path literal takes only pchar", () => {
    expect(toOpenAPIPath("/café/:id").path).toBe("/caf%C3%A9/{id}");
    expect(toOpenAPIPath("/a b/:id").path).toBe("/a%20b/{id}");
  });

  it("keeps escaped characters literal", () => {
    expect(toOpenAPIPath("/time/12\\:30")).toEqual({ path: "/time/12:30", params: [], losses: [] });
  });

  it("percent-encodes escaped braces, as a path literal takes only pchar", () => {
    expect(toOpenAPIPath("/a/\\{x\\}/:id")).toEqual({
      path: "/a/%7Bx%7D/{id}",
      params: ["id"],
      losses: [],
    });
    expect(toOpenAPIPath("/p/:id(\\d{2})").path).toBe("/p/{id}");
  });
});

describe("toOpenAPIPaths", () => {
  it("templates a route without optional syntax once, as toOpenAPIPath does", () => {
    expect(toOpenAPIPaths("/files/**:path")).toEqual([toOpenAPIPath("/files/**:path")]);
  });

  it("templates each route an optional route expands into, fullest first, with its losses, a zero-width match included", () => {
    expect(toOpenAPIPaths("/two/:a?/:b?")).toEqual([
      { path: "/two/{a}/{b}", params: ["a", "b"], losses: [] },
      { path: "/two/{a}", params: ["a"], losses: [] },
      { path: "/two", params: [], losses: [] },
    ]);
    expect(toOpenAPIPaths("/mul/:rest*")).toEqual([
      { path: "/mul/{rest}", params: ["rest"], losses: [{ kind: "catch-all", param: "rest" }] },
      { path: "/mul", params: [], losses: [] },
    ]);
    expect(toOpenAPIPaths("/book{s}?").map(({ path }) => path)).toEqual(["/books", "/book"]);
    expect(toOpenAPIPaths("/grp{/:x}?").map(({ path }) => path)).toEqual(["/grp/{x}", "/grp"]);
    expect(toOpenAPIPaths("/a.b{.:ext}?").map(({ path }) => path)).toEqual(["/a.b.{ext}", "/a.b"]);
    expect(toOpenAPIPaths("/files/:path(.*)").map(({ path, losses }) => [path, losses])).toEqual([
      ["/files/{path}", [{ kind: "catch-all", param: "path" }]],
    ]);
    expect(toOpenAPIPaths("/a/:x?/**").map(({ path, losses }) => [path, losses])).toEqual([
      ["/a/{x}/{_}", [{ kind: "catch-all", param: "_" }]],
      ["/a/{_}", [{ kind: "catch-all", param: "_" }]],
    ]);
  });
});
