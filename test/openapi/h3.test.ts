import { H3, defineHandler, mockEvent, removeRoute } from "h3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineEndpoint, defineEndpoints } from "../../src/index.ts";
import {
  defineOpenAPIHandler,
  formatDiagnostics,
  generateOpenAPIDocument,
  getRouteEntries,
} from "../../src/openapi/index.ts";
import type {
  Diagnostic,
  GeneratedOpenAPIDocument,
  OpenAPIGeneratorConfig,
} from "../../src/openapi/index.ts";
import { openAPIErrors } from "./oas-validator.ts";

const info = { title: "Tracker", version: "1.0.0" };
const config: OpenAPIGeneratorConfig = { document: { info } };

const Issue = z.object({ id: z.number(), title: z.string() });
const getIssue = defineEndpoint({
  method: "GET",
  validate: { params: z.object({ id: z.string() }), response: Issue },

  handler: (event) => ({ id: Number(event.context.validated.params.id), title: "Bug" }),
});
const issues = defineEndpoint({
  get: { validate: { response: z.array(Issue) }, handler: () => [] },
  post: {
    validate: { body: Issue.omit({ id: true }), response: Issue },
    handler: () => ({ id: 1, title: "Bug" }),
  },
});
const ping = defineEndpoint({ handler: () => "pong" });
const health = defineHandler(() => ({ ok: true }));

async function documentOf(app: H3, path = "/_openapi.json") {
  const res = await app.request(path);
  expect(res.status).toBe(200);
  return (await res.json()) as GeneratedOpenAPIDocument["document"];
}

describe("getRouteEntries", () => {
  it("lists every registration of an app in registration order", () => {
    const v2 = new H3().get("/issues/:id", getIssue);
    const app = new H3()
      .get("/issues/:id", getIssue)
      .all("/issues", issues)
      .on("POST", "/ping", ping)
      .get("/health", health)
      .register(defineEndpoints({ "/admin/issues": issues }))
      .mount("/v2", v2);
    expect(getRouteEntries(app)).toEqual([
      { route: "/issues/:id", method: "GET", handler: getIssue },
      { route: "/issues", method: "", handler: issues },
      { route: "/ping", method: "POST", handler: ping },
      { route: "/health", method: "GET", handler: health },
      { route: "/admin/issues", method: "", handler: issues },
      { route: "/v2/issues/:id", method: "GET", handler: getIssue },
    ]);
  });

  it("feeds the generator, which documents the endpoints only", async () => {
    const app = new H3().get("/issues/:id", getIssue).get("/health", health).all("/issues", issues);
    const { document, diagnostics } = await generateOpenAPIDocument(getRouteEntries(app), {
      ...config,
      diagnostics: { "undocumented-route": "warning" },
    });
    expect(Object.keys(document.paths ?? {})).toEqual(["/issues", "/issues/{id}"]);
    expect(Object.keys(document.paths?.["/issues"] ?? {})).toEqual(["get", "post"]);
    expect(diagnostics.map(({ code, route }) => [code, route])).toEqual([
      ["undocumented-route", "/health"],
    ]);
  });
});

describe("defineOpenAPIHandler", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("serves the generated document as compact JSON", async () => {
    const app = new H3().get("/issues/:id", getIssue).all("/issues", issues);
    app.get("/_openapi.json", defineOpenAPIHandler(config));
    const res = await app.request("/_openapi.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json;charset=UTF-8");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const body = await res.text();
    const { document } = await generateOpenAPIDocument(getRouteEntries(app), config);
    expect(body).toBe(JSON.stringify(document));
    expect(openAPIErrors(JSON.parse(body))).toEqual([]);
  });

  it("keeps a cache-control header set before it", async () => {
    const app = new H3().get("/issues/:id", getIssue);
    app.get("/_openapi.json", defineOpenAPIHandler(config), {
      middleware: [
        (event) => {
          event.res.headers.set("cache-control", "public, max-age=60");
        },
      ],
    });
    const res = await app.request("/_openapi.json");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
  });

  it("builds once until the route table changes", async () => {
    const builds: Diagnostic[][] = [];
    const app = new H3().get("/issues/:id", getIssue);
    app.get(
      "/_openapi.json",
      defineOpenAPIHandler({ ...config, onDiagnostics: builds.push.bind(builds) }),
    );
    await documentOf(app);
    const first = await documentOf(app);
    expect(builds).toHaveLength(1);
    expect(Object.keys(first.paths ?? {})).toEqual(["/issues/{id}"]);

    app.all("/issues", issues);
    expect(Object.keys((await documentOf(app)).paths ?? {})).toEqual(["/issues", "/issues/{id}"]);
    expect(builds).toHaveLength(2);

    removeRoute(app, "", "/issues");
    expect(Object.keys((await documentOf(app)).paths ?? {})).toEqual(["/issues/{id}"]);
    await documentOf(app);
    expect(builds).toHaveLength(3);
  });

  it("shares one build between concurrent first requests", async () => {
    const builds: Diagnostic[][] = [];
    const app = new H3().get("/issues/:id", getIssue);
    app.get(
      "/_openapi.json",
      defineOpenAPIHandler({ ...config, onDiagnostics: builds.push.bind(builds) }),
    );
    const bodies = await Promise.all(
      [1, 2, 3].map(async () => (await app.request("/_openapi.json")).text()),
    );
    expect(builds).toHaveLength(1);
    expect(new Set(bodies).size).toBe(1);
  });

  it("builds again after a failed build", async () => {
    let fail = true;
    const app = new H3({ silent: true }).get("/issues/:id", getIssue);
    app.get(
      "/_openapi.json",
      defineOpenAPIHandler({
        ...config,
        hooks: {
          operation: () => {
            if (fail) throw new Error("hook failed");
          },
        },
      }),
    );
    expect((await app.request("/_openapi.json")).status).toBe(500);
    fail = false;
    const res = await app.request("/_openapi.json");
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()).paths)).toEqual(["/issues/{id}"]);
  });

  it("documents each app it is registered on", async () => {
    const handler = defineOpenAPIHandler(config);
    const one = new H3().get("/issues/:id", getIssue).get("/_openapi.json", handler);
    const two = new H3().all("/issues", issues).get("/_openapi.json", handler);
    expect(Object.keys((await documentOf(one)).paths ?? {})).toEqual(["/issues/{id}"]);
    expect(Object.keys((await documentOf(two)).paths ?? {})).toEqual(["/issues"]);
    expect(Object.keys((await documentOf(one)).paths ?? {})).toEqual(["/issues/{id}"]);
  });

  it("documents the whole app a sub-app serving it is mounted in", async () => {
    const docs = new H3().get("/openapi.json", defineOpenAPIHandler(config));
    const app = new H3().get("/issues/:id", getIssue).mount("/docs", docs);
    expect(Object.keys((await documentOf(app, "/docs/openapi.json")).paths ?? {})).toEqual([
      "/issues/{id}",
    ]);
  });

  it("throws outside of an app", () => {
    expect(() => defineOpenAPIHandler(config)(mockEvent("/_openapi.json"))).toThrow(TypeError);
  });

  it("logs the warnings and errors of each build with console.warn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new H3().all("/ping", ping).get("/issues/:id", getIssue).all("/issues", issues);
    app.get("/_openapi.json", defineOpenAPIHandler(config));
    await documentOf(app);
    await documentOf(app);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toBe(
      [
        "[openapi] 1 diagnostic in /_openapi.json:",
        "warning method-unresolved /ping is registered for every method, as is its endpoint: register it for a method, or declare the endpoint method",
      ].join("\n"),
    );
  });

  it("logs nothing when a build has only info diagnostics", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new H3().get("/ping", ping);
    app.get("/_openapi.json", defineOpenAPIHandler(config));
    await documentOf(app);
    expect(warn).not.toHaveBeenCalled();
  });

  it("hands every diagnostic of each build to onDiagnostics instead", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onDiagnostics = vi.fn<(diagnostics: Diagnostic[]) => void>();
    const app = new H3().all("/ping", ping).get("/pong", ping);
    app.get("/_openapi.json", defineOpenAPIHandler({ ...config, onDiagnostics }));
    await documentOf(app);
    expect(warn).not.toHaveBeenCalled();
    expect(onDiagnostics).toHaveBeenCalledOnce();
    expect(onDiagnostics.mock.calls[0]?.[0].map(({ code, severity }) => [code, severity])).toEqual([
      ["method-unresolved", "warning"],
      ["missing-response", "info"],
    ]);
  });
});

describe("formatDiagnostics", () => {
  it("formats one diagnostic per line, with its location", () => {
    expect(
      formatDiagnostics([
        {
          code: "component-conflict",
          severity: "error",
          route: "/b",
          method: "POST",
          pointer: "/paths/~1b/post/requestBody/content/application~1json/schema",
          message: "the schema of component 'User' differs",
        },
        {
          code: "method-unresolved",
          severity: "warning",
          route: "/ping",
          message: "/ping is method-less",
        },
        {
          code: "body-probe-failed",
          severity: "warning",
          route: "/b",
          method: "POST",
          pointer: "/paths/~1b/post/requestBody/required",
          message: "the body schema of application/json (zod) threw on a body-less request: boom",
        },
      ]),
    ).toBe(
      [
        "error component-conflict the schema of component 'User' differs (at #/paths/~1b/post/requestBody/content/application~1json/schema)",
        "warning method-unresolved /ping is method-less",
        "warning body-probe-failed the body schema of application/json (zod) threw on a body-less request: boom (at #/paths/~1b/post/requestBody/required)",
      ].join("\n"),
    );
  });
});
