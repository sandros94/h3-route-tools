import { H3, defineValidatedHandler, readBody } from "h3";
import type { H3Event, Middleware } from "h3";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineEndpoint, getEndpointInput } from "../src/index.ts";

const Params = z.object({ id: z.coerce.number().int() });
const Query = z.object({ limit: z.coerce.number().max(50).default(20) });
const Headers = z.object({ "x-tenant": z.string().transform((s) => s.toUpperCase()) });
const Body = z.object({ title: z.string(), due: z.iso.date().transform((s) => new Date(s)) });

const URL_BASE = "http://localhost";

function request(path: string, init?: RequestInit): Request {
  return new Request(new URL(path, URL_BASE), init);
}

function json(body: unknown, init?: RequestInit): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  };
}

async function fetchVia(app: H3, path: string, init?: RequestInit): Promise<Response> {
  return app.fetch(request(path, init));
}

describe("method gate", () => {
  it("answers only the declared methods, others get 405 with Allow", async () => {
    const ep = defineEndpoint({ method: ["POST", "put"], handler: (event) => event.req.method });
    expect(await (await ep.fetch(request("/", { method: "POST" }))).text()).toBe("POST");
    expect(await (await ep.fetch(request("/", { method: "PUT" }))).text()).toBe("PUT");
    const res = await ep.fetch(request("/", { method: "DELETE" }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST, PUT");
  });

  it("answers HEAD with the GET operation and lists HEAD in Allow", async () => {
    const handler = vi.fn<(event: H3Event) => string>((event) => {
      event.res.headers.set("x-ran", "1");
      return "body";
    });
    const ep = defineEndpoint({ method: "GET", handler });
    const head = await ep.fetch(request("/", { method: "HEAD" }));
    expect(head.status).toBe(200);
    expect(head.headers.get("x-ran")).toBe("1");
    expect(await head.text()).toBe("");
    expect(handler).toHaveBeenCalledOnce();
    const post = await ep.fetch(request("/", { method: "POST" }));
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
  });

  it("answers OPTIONS only when declared", async () => {
    const get = defineEndpoint({ method: "GET", handler: () => "ok" });
    const undeclared = await get.fetch(request("/", { method: "OPTIONS" }));
    expect(undeclared.status).toBe(405);
    expect(undeclared.headers.get("allow")).toBe("GET, HEAD");

    const withOptions = defineEndpoint({ method: ["GET", "OPTIONS"], handler: () => "ok" });
    expect((await withOptions.fetch(request("/", { method: "OPTIONS" }))).status).toBe(200);
    const post = await withOptions.fetch(request("/", { method: "POST" }));
    expect(post.headers.get("allow")).toBe("GET, OPTIONS, HEAD");
  });

  it("answers every method without a method", async () => {
    const ep = defineEndpoint({ handler: (event) => event.req.method });
    for (const method of ["GET", "DELETE", "OPTIONS", "QUERY"]) {
      expect(await (await ep.fetch(request("/", { method }))).text()).toBe(method);
    }
  });

  it("gates a method-specific endpoint mounted on every method", async () => {
    const app = new H3().all("/issues", defineEndpoint({ method: "GET", handler: () => "ok" }));
    expect((await fetchVia(app, "/issues")).status).toBe(200);
    expect((await fetchVia(app, "/issues", { method: "PATCH" })).status).toBe(405);
  });
});

describe("middleware", () => {
  it("runs around the whole operation, before the method gate", async () => {
    const calls: string[] = [];
    const seen: unknown[] = [];
    const outer: Middleware = async (event, next) => {
      calls.push("outer:in");
      seen.push(event.context.validated);
      try {
        return await next();
      } finally {
        calls.push("outer:out");
      }
    };
    const inner: Middleware = () => {
      calls.push("inner");
    };
    const ep = defineEndpoint({
      method: "GET",
      validate: { query: Query },
      middleware: [outer, inner],
      handler: () => {
        calls.push("handler");
        return "ok";
      },
    });
    await ep.fetch(request("/?limit=5"));
    expect(calls).toEqual(["outer:in", "inner", "handler", "outer:out"]);
    expect(seen).toEqual([undefined]);

    calls.length = 0;
    expect((await ep.fetch(request("/", { method: "POST" }))).status).toBe(405);
    expect(calls).toEqual(["outer:in", "inner", "outer:out"]);
  });

  it("can answer instead of the handler", async () => {
    const handler = vi.fn<() => string>(() => "handler");
    const ep = defineEndpoint({ middleware: [() => "middleware"], handler });
    expect(await (await ep.fetch(request("/"))).text()).toBe("middleware");
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("content-type gate", () => {
  it("refuses an undeclared media type with 415 before the handler runs", async () => {
    const handler = vi.fn<() => string>(() => "ok");
    const ep = defineEndpoint({ method: "POST", validate: { body: Body }, handler });
    const res = await ep.fetch(
      request("/", { method: "POST", headers: { "content-type": "text/plain" }, body: "hi" }),
    );
    expect(res.status).toBe(415);
    expect(await res.json()).toMatchObject({
      status: 415,
      statusText: "Unsupported Media Type",
      message: "Unsupported Content-Type: text/plain. Expected one of: application/json",
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("ignores media-type parameters", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: async (event) => (await event.req.json()).title,
    });
    const init = json(
      { title: "a", due: "2026-01-01" },
      { headers: { "content-type": "Application/JSON; charset=utf-8" } },
    );
    expect(await (await ep.fetch(request("/", init))).text()).toBe("a");
  });

  it("validates against the most specific declared media type", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: {
        body: {
          "*/*": z.string().transform(() => "any"),
          "application/*": z.string().transform(() => "application"),
          "application/merge-patch+json": z.object({ title: z.string() }),
        },
      },
      handler: async (event) => {
        const type = event.req.headers.get("content-type");
        return type === "application/merge-patch+json"
          ? event.req.json()
          : { text: await event.req.text(), type };
      },
    });
    const patch = json(
      { title: "a" },
      { headers: { "content-type": "application/merge-patch+json" } },
    );
    expect(await (await ep.fetch(request("/", patch))).json()).toEqual({ title: "a" });
    const xml = { method: "POST", headers: { "content-type": "application/xml" }, body: "<a/>" };
    expect(await (await ep.fetch(request("/", xml))).json()).toEqual({
      text: "<a/>",
      type: "application/xml",
    });
  });

  it("validates a request without body and content-type as undefined", async () => {
    const required = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: (event) => event.req.json(),
    });
    expect((await required.fetch(request("/", { method: "POST" }))).status).toBe(400);

    const optional = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ title: z.string() }).default({ title: "none" }) },
      handler: async (event) => (await event.req.json()).title,
    });
    expect(await (await optional.fetch(request("/", { method: "POST" }))).text()).toBe("none");
  });

  it("refuses a body without content-type with 415", async () => {
    const reading = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: (event) => event.req.json(),
    });
    const res = await reading.fetch(
      request("/", { method: "POST", body: new TextEncoder().encode("{}") }),
    );
    expect(res.status).toBe(415);

    const handler = vi.fn<() => string>(() => "ok");
    const ignoring = defineEndpoint({ method: "POST", validate: { body: Body }, handler });
    const announced = await ignoring.fetch(
      request("/", { method: "POST", headers: { "content-length": "2" }, body: "{}" }),
    );
    expect(announced.status).toBe(415);
    expect(handler).not.toHaveBeenCalled();
  });

  it("passes streamed media types through raw and unvalidated", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      stream: { body: { "application/octet-stream": true } },
      handler: async (event) => new Uint8Array(await event.req.arrayBuffer()).length,
    });
    const bytes = { method: "POST", headers: { "content-type": "application/octet-stream" } };
    const res = await ep.fetch(request("/", { ...bytes, body: new Uint8Array([1, 2, 3]) }));
    expect(await res.text()).toBe("3");
    const other = { method: "POST", headers: { "content-type": "text/plain" }, body: "x" };
    expect((await ep.fetch(request("/", other))).status).toBe(415);
  });

  it("leaves requests alone without a body schema", async () => {
    const ep = defineEndpoint({ method: "POST", handler: (event) => readBody(event) });
    const res = await ep.fetch(request("/", json({ anything: true })));
    expect(await res.json()).toEqual({ anything: true });
  });
});

describe("params, query and headers", () => {
  it("stores each declared part's OUTPUT on context.validated", async () => {
    let context: H3Event["context"] | undefined;
    const ep = defineEndpoint({
      validate: { params: Params, query: Query, headers: Headers },
      handler: (event) => {
        context = event.context;
        return null;
      },
    });
    const app = new H3().get("/issues/:id", ep);
    await fetchVia(app, "/issues/7?limit=5", { headers: { "X-Tenant": "acme" } });
    expect(context?.validated).toEqual({
      params: { id: 7 },
      query: { limit: 5 },
      headers: { "x-tenant": "ACME" },
    });
    expect(context?.params).toEqual({ id: "7" });
  });

  it("stores only the declared parts", async () => {
    let validated: unknown;
    const ep = defineEndpoint({
      validate: { query: Query },
      handler: (event) => {
        validated = event.context.validated;
        return null;
      },
    });
    await ep.fetch(request("/"));
    expect(validated).toEqual({ query: { limit: 20 } });
  });

  it("reads parts the way h3 does", async () => {
    let validated: unknown;
    const ep = defineEndpoint({
      validate: {
        params: z.object({ name: z.string() }),
        query: z.object({ tag: z.array(z.string()) }),
      },
      handler: (event) => {
        validated = event.context.validated;
        return null;
      },
    });
    await fetchVia(new H3().get("/files/:name", ep), "/files/a%20b?tag=x&tag=y");
    expect(validated).toEqual({ params: { name: "a%20b" }, query: { tag: ["x", "y"] } });
  });

  it("refuses invalid parts with the same 400 as h3's validated handler", async () => {
    const ours = defineEndpoint({ validate: { query: Query }, handler: () => null });
    const h3 = defineValidatedHandler({ validate: { query: Query }, handler: () => null });
    const [a, b] = await Promise.all([
      ours.fetch(request("/?limit=99")),
      h3.fetch(request("/?limit=99")),
    ]);
    expect(a.status).toBe(400);
    expect(a.statusText).toBe(b.statusText);
    const body = await a.json();
    expect(body).toEqual(await b.json());
    expect(body).toMatchObject({
      statusText: "Validation failed",
      data: { message: "Validation failed" },
    });
    expect(body).not.toHaveProperty("stack");
  });

  it("validates params, then query, then headers, before the handler", async () => {
    const handler = vi.fn<() => null>(() => null);
    const sources: unknown[] = [];
    const ep = defineEndpoint({
      validate: {
        params: Params,
        query: Query,
        headers: Headers,
        onError: (result) => {
          sources.push(result._source);
          return { status: 400 };
        },
      },
      handler,
    });
    const app = new H3().get("/issues/:id", ep);
    expect((await fetchVia(app, "/issues/x?limit=99")).status).toBe(400);
    expect((await fetchVia(app, "/issues/1?limit=99")).status).toBe(400);
    expect((await fetchVia(app, "/issues/1")).status).toBe(400);
    expect(sources).toEqual(["params", "query", "headers"]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("builds the error from validate.onError", async () => {
    const ep = defineEndpoint({
      validate: {
        headers: Headers,
        onError: (result) => ({
          status: 422,
          statusText: "Unprocessable",
          message: `${result._source}: ${result.issues.length} issue`,
        }),
      },
      handler: () => null,
    });
    const h3 = defineValidatedHandler({
      validate: {
        headers: Headers,
        onError: (result) => ({
          status: 422,
          statusText: "Unprocessable",
          message: `${result._source}: ${result.issues.length} issue`,
        }),
      },
      handler: () => null,
    });
    const [a, b] = await Promise.all([ep.fetch(request("/")), h3.fetch(request("/"))]);
    expect(a.status).toBe(422);
    const body = await a.json();
    expect(body).toEqual(await b.json());
    expect(body).toMatchObject({ message: "headers: 1 issue" });
  });
});

describe("body", () => {
  const due = "2026-03-01";

  it("resolves req.json() to the validated OUTPUT, as often as read", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: async (event) => {
        const first = await event.req.json();
        const second = await event.req.json();
        return {
          first: first.due instanceof Date,
          same: first.due.getTime() === second.due.getTime(),
        };
      },
    });
    expect(await (await ep.fetch(request("/", json({ title: "a", due })))).json()).toEqual({
      first: true,
      same: true,
    });
  });

  it("refuses an invalid body with the same 400 as h3's validated handler", async () => {
    const ours = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: (event) => event.req.json(),
    });
    const h3 = defineValidatedHandler({
      validate: { body: Body },
      handler: (event) => event.req.json(),
    });
    const init = () => json({ title: 1 });
    const [a, b] = await Promise.all([
      ours.fetch(request("/", init())),
      h3.fetch(request("/", init())),
    ]);
    expect(a.status).toBe(400);
    expect(await a.json()).toEqual(await b.json());
  });

  it("passes the body source to validate.onError", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: {
        body: Body,
        onError: (result) => ({ status: 422, message: `${result._source}` }),
      },
      handler: (event) => event.req.json(),
    });
    const res = await ep.fetch(request("/", json({ title: 1 })));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ message: "body" });
  });

  it("refuses malformed JSON like h3", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: (event) => event.req.json(),
    });
    const res = await ep.fetch(request("/", { ...json(null), body: "{" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ message: "Invalid JSON body" });
  });

  it("returns the original text from req.text(), once the body is valid", async () => {
    const raw = `{ "title" : "caffè ☕",\n  "due": "${due}" }  `;
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: async (event) => ({ text: await event.req.text(), json: await event.req.json() }),
    });
    const res = await ep.fetch(request("/", { ...json(null), body: raw }));
    expect(await res.json()).toEqual({
      text: raw,
      json: { title: "caffè ☕", due: `${due}T00:00:00.000Z` },
    });
    const invalid = await ep.fetch(request("/", { ...json(null), body: `{ "title": 1 }` }));
    expect(invalid.status).toBe(400);
  });

  it("returns validated but untransformed data from h3's readBody", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: (event) => readBody(event),
    });
    expect(await (await ep.fetch(request("/", json({ title: "a", due })))).json()).toEqual({
      title: "a",
      due,
    });
    expect((await ep.fetch(request("/", json({ title: "a" })))).status).toBe(400);
  });

  it("validates multipart bodies as h3 parses them and returns the FormData", async () => {
    const Upload = z.object({
      title: z.string(),
      tags: z.array(z.string()),
      file: z.instanceof(File),
    });
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: { "multipart/form-data": Upload } },
      handler: async (event) => {
        const form = await event.req.formData();
        const file = form.get("file") as File;
        return { tags: form.getAll("tags"), file: [file.name, await file.text()] };
      },
    });
    const form = new FormData();
    form.append("title", "a");
    form.append("tags", "x");
    form.append("tags", "y");
    form.append("file", new Blob(["hello"]), "hello.txt");
    const res = await ep.fetch(request("/", { method: "POST", body: form }));
    expect(await res.json()).toEqual({ tags: ["x", "y"], file: ["hello.txt", "hello"] });

    form.delete("tags");
    form.append("tags", "x");
    expect((await ep.fetch(request("/", { method: "POST", body: form }))).status).toBe(400);
  });

  it("validates urlencoded bodies as h3 parses them, whichever reader", async () => {
    const urlencoded = (handler: (event: H3Event) => unknown) =>
      defineEndpoint({
        method: "POST",
        validate: {
          body: { "application/x-www-form-urlencoded": z.object({ tag: z.array(z.string()) }) },
        },
        handler,
      });
    const post = (body: string) =>
      request("/", { method: "POST", body: new URLSearchParams(body) });
    const text = urlencoded((event) => event.req.text());
    const parsed = urlencoded((event) => readBody(event));
    const form = urlencoded(async (event) => (await event.req.formData()).getAll("tag"));

    expect(await (await text.fetch(post("tag=a&tag=b"))).text()).toBe("tag=a&tag=b");
    expect(await (await parsed.fetch(post("tag=a&tag=b"))).json()).toEqual({ tag: ["a", "b"] });
    expect(await (await form.fetch(post("tag=a&tag=b"))).json()).toEqual(["a", "b"]);
    for (const ep of [text, parsed, form]) expect((await ep.fetch(post("tag=a"))).status).toBe(400);
  });

  it("refuses req.json() on a body of another media type", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: { "text/plain": z.string() } },
      handler: (event) => event.req.json(),
    });
    const res = await ep.fetch(request("/", { method: "POST", body: "{}" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ message: "Invalid JSON body" });
  });

  it("keeps arrayBuffer(), bytes() and blob() raw and unvalidated", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: async (event) => [
        new Uint8Array(await event.req.arrayBuffer()).length,
        (await event.req.bytes()).length,
        (await event.req.blob()).size,
      ],
    });
    const res = await ep.fetch(request("/", { ...json(null), body: "{}" }));
    expect(await res.json()).toEqual([2, 2, 2]);
  });

  it("keeps the rest of the request working", async () => {
    let seen: unknown;
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      handler: async (event) => {
        const clone = event.req.clone();
        seen = {
          request: event.req instanceof Request,
          url: event.req.url,
          method: event.req.method,
          header: event.req.headers.get("content-type"),
          signal: event.req.signal instanceof AbortSignal,
          clone: await clone.text(),
        };
        return event.req.json();
      },
    });
    const res = await ep.fetch(request("/x", json({ title: "a", due })));
    expect(res.status).toBe(200);
    expect(seen).toEqual({
      request: true,
      url: `${URL_BASE}/x`,
      method: "POST",
      header: "application/json",
      signal: true,
      clone: JSON.stringify({ title: "a", due }),
    });
  });
});

describe("getEndpointInput", () => {
  it("reads the validated parts, h3's raw values otherwise, and the request", async () => {
    let input: unknown;
    let req: unknown;
    const ep = defineEndpoint({
      validate: { params: Params },
      handler: (event) => {
        req = event.req;
        input = getEndpointInput(event);
        return null;
      },
    });
    await fetchVia(new H3().get("/issues/:id", ep), "/issues/3?tag=a&tag=b", {
      headers: { "X-Tenant": "acme" },
    });
    expect(input).toEqual({
      params: { id: 3 },
      query: { tag: ["a", "b"] },
      headers: { "x-tenant": "acme" },
      req,
    });
  });
});
