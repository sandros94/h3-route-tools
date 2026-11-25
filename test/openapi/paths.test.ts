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
      losses: [{ kind: "unnamed", param: "0" }],
    });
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

  it("keeps escaped characters literal", () => {
    expect(toOpenAPIPath("/time/12\\:30")).toEqual({ path: "/time/12:30", params: [], losses: [] });
  });

  it("percent-encodes literal braces, which scanRoute reports", () => {
    expect(toOpenAPIPath("/a/{x}/:id")).toEqual({
      path: "/a/%7Bx%7D/{id}",
      params: ["id"],
      losses: [],
    });
    expect(scanRoute("/a/\\{x}").literalBrace).toBe(true);
    expect(scanRoute("/p/:id(\\d{2})")).toMatchObject({ path: "/p/{id}", literalBrace: false });
  });
});
