import { H3, HTTPError, getRouterParams } from "h3";
import type { Middleware } from "h3";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint, defineEndpoints } from "../src/index.ts";
import type { InferRoutes, PrefixRoutes } from "../src/index.ts";
import { createEndpointFetch } from "../src/fetch/index.ts";

const Issue = z.object({ id: z.number(), title: z.string() });

const issues = defineEndpoint({
  validate: { params: z.object({ project: z.string() }) },
  get: { handler: (event) => [{ id: 1, title: event.context.validated.params.project }] },
  post: {
    validate: { body: z.object({ title: z.string() }), response: { 201: Issue } },
    handler: async (event) => {
      event.res.status = 201;
      return { id: 2, title: (await event.req.json()).title };
    },
  },
});
const health = defineEndpoint({ method: "GET", handler: () => ({ ok: true }) });
const echo = defineEndpoint({ handler: (event) => ({ method: event.req.method }) });
const params = defineEndpoint({ handler: (event) => getRouterParams(event) });

function tag(name: string): Middleware {
  return (event) => {
    event.res.headers.append("x-trace", name);
  };
}

describe("defineEndpoints", () => {
  it("registers each path as one endpoint answering every method", async () => {
    const app = new H3().register(
      defineEndpoints({ "/projects/:project/issues": issues, "/health": health, "/echo": echo }),
    );
    expect(await (await app.request("/projects/web/issues")).json()).toEqual([
      { id: 1, title: "web" },
    ]);
    expect((await app.request("/health")).status).toBe(200);
    expect(await (await app.request("/echo", { method: "PUT" })).json()).toEqual({
      method: "PUT",
    });
  });

  it("answers methods an endpoint does not declare with its own 405 and Allow", async () => {
    const app = new H3().register(
      defineEndpoints({ "/projects/:project/issues": issues, "/health": health }),
    );
    const multi = await app.request("/projects/web/issues", { method: "DELETE" });
    expect(multi.status).toBe(405);
    expect(multi.headers.get("allow")).toBe("GET, POST, HEAD");
    const single = await app.request("/health", { method: "POST" });
    expect(single.status).toBe(405);
    expect(single.headers.get("allow")).toBe("GET, HEAD");
    expect((await app.request("/health", { method: "HEAD" })).status).toBe(200);
  });

  it("registers nested records under their path as prefix", async () => {
    const v1 = defineEndpoints({ "/health": health, "/": echo });
    const api = defineEndpoints({ "/projects/:project/issues": issues, "/v1": v1 });
    const app = new H3().register(defineEndpoints({ "/api": api, "/files/**:path": params }));
    expect(app["~routes"].map((route) => route.route)).toEqual([
      "/api/projects/:project/issues",
      "/api/v1/health",
      "/api/v1",
      "/files/**:path",
    ]);
    expect((await app.request("/api/v1/health")).status).toBe(200);
    expect((await app.request("/api/v1")).status).toBe(200);
    expect(await (await app.request("/files/a/b.txt")).json()).toEqual({ path: "a/b.txt" });
    expect((await app.request("/v1/health")).status).toBe(404);
  });

  it("exposes its record and middleware as frozen data", () => {
    const guard = tag("guard");
    const plugin = defineEndpoints({ "/health": health }, { middleware: [guard] });
    expect(plugin["~endpoints"]).toEqual({ routes: { "/health": health }, middleware: [guard] });
    expect(Object.isFrozen(plugin["~endpoints"])).toBe(true);
    expect(Object.isFrozen(plugin["~endpoints"].routes)).toBe(true);
    expect(Object.isFrozen(plugin["~endpoints"].middleware)).toBe(true);
  });

  it("validates the params h3 reads for unnamed captures", async () => {
    const rest = defineEndpoint({
      validate: {
        params: z
          .object({ id: z.string(), 0: z.string().optional(), _: z.string().optional() })
          .strict(),
      },
      handler: (event) => event.context.validated.params,
    });
    const app = new H3().register(defineEndpoints({ "/f/:id/**": rest }));
    expect(await (await app.request("/f/1/a/b")).json()).toEqual({ id: "1", 0: "a/b", _: "a/b" });
    expect(await (await app.request("/f/1")).json()).toEqual({ id: "1" });
  });

  it("normalizes the prefixes of nested records", async () => {
    const inner = defineEndpoints({ "/health": health });
    const app = new H3().register(defineEndpoints({ "/": inner, "/api/": inner }));
    expect(app["~routes"].map((route) => route.route)).toEqual(["/health", "/api/health"]);
  });

  it("runs record middleware outermost first, only for its own routes", async () => {
    const admin = defineEndpoints({ "/stats": health }, { middleware: [tag("admin")] });
    const app = new H3().register(
      defineEndpoints(
        { "/admin": admin, "/health": health },
        { middleware: [tag("root"), tag("app")] },
      ),
    );
    const res = await app.request("/admin/stats");
    expect(res.headers.get("x-trace")).toBe("root, app, admin");
    expect((await app.request("/health")).headers.get("x-trace")).toBe("root, app");
    const other = new H3().register(defineEndpoints({ "/echo": echo })).register(admin);
    expect((await other.request("/echo")).headers.get("x-trace")).toBeNull();
  });

  it("lets record middleware answer before the endpoint", async () => {
    const guard: Middleware = (event) => {
      if (event.req.headers.get("authorization") !== "admin") {
        throw HTTPError.status(401, "Unauthorized");
      }
    };
    const app = new H3().register(
      defineEndpoints({ "/admin": defineEndpoints({ "/stats": health }, { middleware: [guard] }) }),
    );
    expect((await app.request("/admin/stats")).status).toBe(401);
    expect(
      (await app.request("/admin/stats", { headers: { authorization: "admin" } })).status,
    ).toBe(200);
  });
});

describe("defineEndpoints decodeParams", () => {
  const Name = z.object({ name: z.string() });
  const named = (def: { decodeParams?: boolean } = {}) =>
    defineEndpoint({
      ...def,
      validate: { params: Name },
      handler: (event) => event.context.validated.params,
    });
  const read = async (app: H3, path: string) => (await app.request(path)).json();

  it("sets the default of every endpoint of the record", async () => {
    const app = new H3()
      .register(defineEndpoints({ "/raw/:name": named() }, { decodeParams: false }))
      .register(defineEndpoints({ "/decoded/:name": named() }))
      .all("/plain/:name", named());
    expect(await read(app, "/raw/a%20b")).toEqual({ name: "a%20b" });
    expect(await read(app, "/decoded/a%20b")).toEqual({ name: "a b" });
    expect(await read(app, "/plain/a%20b")).toEqual({ name: "a b" });
  });

  it("lets the innermost record override the outer ones", async () => {
    const inner = defineEndpoints({ "/:name": named() }, { decodeParams: true });
    const unset = defineEndpoints({ "/:name": named() });
    const app = new H3().register(
      defineEndpoints(
        { "/inner": inner, "/unset": unset, "/outer/:name": named() },
        { decodeParams: false },
      ),
    );
    expect(await read(app, "/inner/a%20b")).toEqual({ name: "a b" });
    expect(await read(app, "/unset/a%20b")).toEqual({ name: "a%20b" });
    expect(await read(app, "/outer/a%20b")).toEqual({ name: "a%20b" });
  });

  it("yields to the endpoint's own setting", async () => {
    const app = new H3()
      .register(
        defineEndpoints(
          { "/decoded/:name": named({ decodeParams: true }) },
          { decodeParams: false },
        ),
      )
      .register(defineEndpoints({ "/raw/:name": named({ decodeParams: false }) }));
    expect(await read(app, "/decoded/a%20b")).toEqual({ name: "a b" });
    expect(await read(app, "/raw/a%20b")).toEqual({ name: "a%20b" });
  });

  it("survives mounting the app as a sub-app", async () => {
    const sub = new H3().register(defineEndpoints({ "/:name": named() }, { decodeParams: false }));
    const app = new H3().mount("/sub", sub);
    expect(await read(app, "/sub/a%20b")).toEqual({ name: "a%20b" });
  });

  it("keeps the endpoint the registered handler", () => {
    const ep = named();
    const app = new H3().register(defineEndpoints({ "/:name": ep }, { decodeParams: false }));
    expect(app["~routes"].map((route) => route.handler)).toEqual([ep]);
  });

  it("exposes its decodeParams as frozen data", () => {
    const ep = named();
    expect(defineEndpoints({ "/:name": ep }, { decodeParams: false })["~endpoints"]).toEqual({
      routes: { "/:name": ep },
      middleware: [],
      decodeParams: false,
    });
    expect(defineEndpoints({ "/:name": ep })["~endpoints"]).not.toHaveProperty("decodeParams");
  });
});

describe("typed client over a composed app", () => {
  const v1 = defineEndpoints({ "/health": health });
  const routes = defineEndpoints({
    "/api": defineEndpoints({ "/projects/:project/issues": issues, "/v1": v1 }),
    "/echo": echo,
  });
  const app = new H3().register(routes);
  const $fetch = createEndpointFetch<InferRoutes<typeof routes>>({ fetch: app.request, retry: 0 });

  it("reaches nested endpoints by their full path", async () => {
    expect(
      await $fetch("/api/projects/:project/issues", {
        method: "POST",
        routerParams: { project: "web" },
        body: { title: "Bug" },
      }),
    ).toEqual({ id: 2, title: "Bug" });
    expect(await $fetch("/api/v1/health")).toEqual({ ok: true });
    expect(await $fetch("/echo", { method: "PATCH" })).toEqual({ method: "PATCH" });
  });

  it("follows sub-apps mounted with h3", async () => {
    const mounted = new H3().mount("/v2", new H3().register(v1));
    const client = createEndpointFetch<PrefixRoutes<"/v2", InferRoutes<typeof v1>>>({
      fetch: mounted.request,
      retry: 0,
    });
    expect(await client("/v2/health")).toEqual({ ok: true });
  });
});
