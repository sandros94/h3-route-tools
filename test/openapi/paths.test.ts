import { describe, expect, it } from "vitest";

import { scanRoute, toOpenAPIPath } from "../../src/openapi/paths.ts";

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
    expect(scanRoute("/grp{/:x}?").optionalGroup).toBe(true);
    expect(scanRoute("/book{s}").optionalGroup).toBe(false);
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

  it("reads an optional lone param after text as an optional param, as rou3 does", () => {
    expect(scanRoute("/a/*-{:x}?")).toMatchObject({
      path: "/a/{0}-{x}",
      optionalGroup: false,
      losses: [
        { kind: "unnamed", param: "0" },
        { kind: "catch-all", param: "0" },
        { kind: "optional", param: "x" },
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

  it("percent-encodes escaped braces, which scanRoute reports", () => {
    expect(toOpenAPIPath("/a/\\{x\\}/:id")).toEqual({
      path: "/a/%7Bx%7D/{id}",
      params: ["id"],
      losses: [],
    });
    expect(scanRoute("/a/\\{x\\}").literalBrace).toBe(true);
    expect(scanRoute("/p/:id(\\d{2})")).toMatchObject({ path: "/p/{id}", literalBrace: false });
  });
});
