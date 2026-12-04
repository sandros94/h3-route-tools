import { H3, defineHandler, mockEvent, removeRoute } from "h3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineEndpoint, defineEndpoints } from "../../src/index.ts";
import type { Diagnostic } from "../../src/openapi/diagnostics.ts";
import { generateOpenAPIDocument } from "../../src/openapi/generate.ts";
import type {
  GeneratedOpenAPIDocument,
  OpenAPIGeneratorOptions,
} from "../../src/openapi/generate.ts";
import {
  createDocumentCache,
  defineOpenAPIHandler,
  getRouteEntries,
  setDocumentHeaders,
} from "../../src/openapi/h3.ts";
import type { DocumentCache } from "../../src/openapi/h3.ts";
import { info } from "./generator.ts";
import { findOpenAPIErrors } from "./oas-validator.ts";

const config: OpenAPIGeneratorOptions = { document: { info } };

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

    const entries = getRouteEntries(app);

    expect(entries).toEqual([
      { route: "/issues/:id", method: "GET", handler: getIssue },
      { route: "/issues", method: "", handler: issues },
      { route: "/ping", method: "POST", handler: ping },
      { route: "/health", method: "GET", handler: health },
      { route: "/admin/issues", method: "", handler: issues },
      { route: "/v2/issues/:id", method: "GET", handler: getIssue },
    ]);
  });

  it("skips a registration without a route, which h3's route table allows", () => {
    const app = new H3().get("/health", health);
    app["~routes"].push({ handler: health });

    const entries = getRouteEntries(app);

    expect(entries).toEqual([{ route: "/health", method: "GET", handler: health }]);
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

    const response = await app.request("/_openapi.json");
    const body = await response.text();
    const { document } = await generateOpenAPIDocument(getRouteEntries(app), config);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json;charset=UTF-8");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(body).toBe(JSON.stringify(document));
    expect(findOpenAPIErrors(JSON.parse(body))).toEqual([]);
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

    const response = await app.request("/_openapi.json");

    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
  });

  it("builds once until the route table changes", async () => {
    const builds: Diagnostic[][] = [];
    const app = new H3().get("/issues/:id", getIssue);
    app.get(
      "/_openapi.json",
      defineOpenAPIHandler({ ...config, onDiagnostics: builds.push.bind(builds) }),
    );

    await readDocument(app);
    const first = await readDocument(app);

    expect(builds).toHaveLength(1);
    expect(Object.keys(first.paths ?? {})).toEqual(["/issues/{id}"]);

    app.all("/issues", issues);
    const added = await readDocument(app);

    expect(Object.keys(added.paths ?? {})).toEqual(["/issues", "/issues/{id}"]);
    expect(builds).toHaveLength(2);

    removeRoute(app, "", "/issues");
    const removed = await readDocument(app);
    await readDocument(app);

    expect(Object.keys(removed.paths ?? {})).toEqual(["/issues/{id}"]);
    expect(builds).toHaveLength(3);
  });

  it("builds again when a registration changes its route, method or handler", async () => {
    const builds: Diagnostic[][] = [];
    const getOther = defineEndpoint({
      method: "GET",
      openapi: { summary: "Other" },

      handler: () => "other",
    });
    const [other] = new H3().get("/tickets/:id", getOther)["~routes"];
    const app = new H3().get("/issues/:id", getIssue);
    app.get(
      "/_openapi.json",
      defineOpenAPIHandler({ ...config, onDiagnostics: builds.push.bind(builds) }),
    );

    await readDocument(app);
    app["~routes"][0] = { ...app["~routes"][0]!, route: "/tickets/:id" };
    const route = await readDocument(app);
    app["~routes"][0] = { ...app["~routes"][0]!, method: "HEAD" };
    const method = await readDocument(app);
    app["~routes"][0] = { ...app["~routes"][0]!, handler: other!.handler };
    const handler = await readDocument(app);

    expect(builds).toHaveLength(4);
    expect(Object.keys(route.paths ?? {})).toEqual(["/tickets/{id}"]);
    expect(Object.keys(method.paths?.["/tickets/{id}"] ?? {})).toEqual(["head"]);
    expect(handler.paths?.["/tickets/{id}"]?.head?.summary).toBe("Other");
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
    let shouldFail = true;
    const app = new H3({ silent: true }).get("/issues/:id", getIssue);
    app.get(
      "/_openapi.json",
      defineOpenAPIHandler({
        ...config,
        hooks: {
          operation: () => {
            if (shouldFail) throw new Error("hook failed");
          },
        },
      }),
    );

    const failed = await app.request("/_openapi.json");
    shouldFail = false;
    const response = await app.request("/_openapi.json");

    expect(failed.status).toBe(500);
    expect(response.status).toBe(200);
    expect(Object.keys((await response.json()).paths)).toEqual(["/issues/{id}"]);
  });

  it("keeps the build of a newer route table when an older build fails", async () => {
    const builds: Diagnostic[][] = [];
    let operationCount = 0;
    const app = new H3({ silent: true }).get("/issues/:id", getIssue);
    app.get(
      "/_openapi.json",
      defineOpenAPIHandler({
        ...config,
        onDiagnostics: builds.push.bind(builds),
        hooks: {
          operation: () => {
            operationCount++;
            if (operationCount === 1) throw new Error("hook failed");
          },
        },
      }),
    );

    const failed = app.request("/_openapi.json");
    app.all("/issues", issues);
    const passed = app.request("/_openapi.json");
    const statuses = [(await failed).status, (await passed).status];
    await readDocument(app);

    expect(statuses).toEqual([500, 200]);
    expect(builds).toHaveLength(1);
  });

  it("documents each app it is registered on", async () => {
    const handler = defineOpenAPIHandler(config);
    const one = new H3().get("/issues/:id", getIssue).get("/_openapi.json", handler);
    const two = new H3().all("/issues", issues).get("/_openapi.json", handler);

    const documents = [await readDocument(one), await readDocument(two), await readDocument(one)];

    expect(documents.map(({ paths }) => Object.keys(paths ?? {}))).toEqual([
      ["/issues/{id}"],
      ["/issues"],
      ["/issues/{id}"],
    ]);
  });

  it("documents the whole app a sub-app serving it is mounted in", async () => {
    const docs = new H3().get("/openapi.json", defineOpenAPIHandler(config));
    const app = new H3().get("/issues/:id", getIssue).mount("/docs", docs);

    const document = await readDocument(app, "/docs/openapi.json");

    expect(Object.keys(document.paths ?? {})).toEqual(["/issues/{id}"]);
  });

  it("throws outside of an app", () => {
    const handler = defineOpenAPIHandler(config);

    expect(() => handler(mockEvent("/_openapi.json"))).toThrow(
      new TypeError("defineOpenAPIHandler serves the app it is registered on"),
    );
  });

  it("logs the warnings and errors of each build with console.warn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new H3().all("/ping", ping).get("/issues/:id", getIssue).all("/issues", issues);
    app.get("/_openapi.json", defineOpenAPIHandler(config));

    await readDocument(app);
    await readDocument(app);

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toBe(
      [
        "[openapi] 1 diagnostic in /_openapi.json:",
        "warning method-unresolved /ping is registered for every method, as is its endpoint: register it for a method, or declare the endpoint method",
      ].join("\n"),
    );
  });

  it("counts the logged diagnostics in the plural", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new H3().all("/ping", ping).all("/pong", ping);
    app.get("/_openapi.json", defineOpenAPIHandler(config));

    await readDocument(app);

    expect(warn.mock.calls[0]?.[0]).toMatch(/^\[openapi\] 2 diagnostics in \/_openapi\.json:\n/);
  });

  it("logs nothing when a build has only info diagnostics", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new H3().get("/ping", ping);
    app.get("/_openapi.json", defineOpenAPIHandler(config));

    await readDocument(app);

    expect(warn).not.toHaveBeenCalled();
  });

  it("hands every diagnostic of each build to onDiagnostics instead", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onDiagnostics = vi.fn<(diagnostics: Diagnostic[]) => void>();
    const app = new H3().all("/ping", ping).get("/pong", ping);
    app.get("/_openapi.json", defineOpenAPIHandler({ ...config, onDiagnostics }));

    await readDocument(app);

    expect(warn).not.toHaveBeenCalled();
    expect(onDiagnostics).toHaveBeenCalledOnce();
    expect(onDiagnostics.mock.calls[0]?.[0].map(({ code, severity }) => [code, severity])).toEqual([
      ["method-unresolved", "warning"],
      ["missing-response", "info"],
    ]);
  });
});

/** Reads the document an app serves at `path`, asserting a 200. */
async function readDocument(
  app: H3,
  path = "/_openapi.json",
): Promise<GeneratedOpenAPIDocument["document"]> {
  const response = await app.request(path);
  expect(response.status).toBe(200);

  return (await response.json()) as GeneratedOpenAPIDocument["document"];
}

type DocumentCacheBuild = Parameters<DocumentCache>[1];

describe("createDocumentCache", () => {
  const entries = [{ route: "/a", method: "GET", handler: () => "a" }];

  it("builds once for the same entries, and again when they change", async () => {
    const cache = createDocumentCache();
    const build = vi.fn<DocumentCacheBuild>(async (built) => `${built.length}`);

    expect(await cache(entries, build)).toBe("1");
    expect(await cache([...entries], build)).toBe("1");
    expect(build).toHaveBeenCalledOnce();
    expect(
      await cache([...entries, { route: "/b", method: "GET", handler: () => "b" }], build),
    ).toBe("2");
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("drops a failed build, so the next call builds again", async () => {
    const cache = createDocumentCache();
    const failing = vi.fn<DocumentCacheBuild>(async () => Promise.reject(new Error("broken")));

    await expect(cache(entries, failing)).rejects.toThrow("broken");
    expect(await cache(entries, async () => "ok")).toBe("ok");
  });
});

describe("setDocumentHeaders", () => {
  it("sets the JSON content type and no-cache, keeping a cache-control already set", () => {
    const fresh = mockEvent("/_openapi.json");
    const cached = mockEvent("/_openapi.json");
    cached.res.headers.set("cache-control", "max-age=60");
    setDocumentHeaders(fresh);
    setDocumentHeaders(cached);

    expect(fresh.res.headers.get("content-type")).toBe("application/json;charset=UTF-8");
    expect(fresh.res.headers.get("cache-control")).toBe("no-cache");
    expect(cached.res.headers.get("cache-control")).toBe("max-age=60");
  });
});
