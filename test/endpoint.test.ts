import type { StandardSchemaV1 } from "@standard-schema/spec";
import {
  H3,
  assertBodySize,
  defineValidatedHandler,
  getRouterParams,
  getValidatedRouterParams,
  HTTPResponse,
  EventStream,
  noContent,
  redirect,
  redirectBack,
  readBody,
} from "h3";
import type { H3Event, HTTPError, Middleware } from "h3";
import { noContent as otherNoContent } from "h3-copy";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineEndpoint, defineEndpoints, getEndpointInput } from "../src/index.ts";
import type { AnyEndpoint, ValidationErrorHook } from "../src/index.ts";

const Params = z.object({ id: z.coerce.number().int() });
const Query = z.object({ limit: z.coerce.number().max(50).default(20) });
const Headers = z.object({ "x-tenant": z.string().transform((s) => s.toUpperCase()) });
const Body = z.object({ title: z.string(), due: z.iso.date().transform((s) => new Date(s)) });

const URL_BASE = "http://localhost";
const DATE = "2026-03-01";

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
      text: "application",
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

  it("passes raw media types through unvalidated", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      raw: { body: { "application/octet-stream": true } },

      handler: async (event) => new Uint8Array(await event.req.arrayBuffer()).length,
    });
    const bytes = { method: "POST", headers: { "content-type": "application/octet-stream" } };
    const res = await ep.fetch(request("/", { ...bytes, body: new Uint8Array([1, 2, 3]) }));
    expect(await res.text()).toBe("3");
    const other = { method: "POST", headers: { "content-type": "text/plain" }, body: "x" };
    expect((await ep.fetch(request("/", other))).status).toBe(415);
  });

  it("refuses json(), text() and formData() on a raw media type with 415", async () => {
    const readers = ["json", "text", "formData"] as const;
    for (const reader of readers) {
      const ep = defineEndpoint({
        method: "POST",
        validate: { body: Body },
        raw: { body: { "application/octet-stream": true } },

        handler: (event) => event.req[reader](),
      });
      const res = await ep.fetch(
        request("/", {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: JSON.stringify({ title: 1, due: "never" }),
        }),
      );
      expect(res.status).toBe(415);
      expect(await res.json()).toMatchObject({
        statusText: "Unsupported Media Type",
        message:
          "Unsupported Content-Type: application/octet-stream. Expected one of: application/json",
      });
    }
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

  it("reads an absent header named after an Object.prototype member as absent", async () => {
    const ep = defineEndpoint({
      validate: { headers: z.object({ constructor: z.string().optional() }) },

      handler: () => null,
    });

    const response = await ep.fetch(request("/"));

    expect(response.status).toBe(200);
  });

  it("reads an absent param named after an Object.prototype member as absent", async () => {
    const ep = defineEndpoint({
      validate: { params: z.object({ id: z.string(), toString: z.string().optional() }) },

      handler: () => null,
    });

    const response = await fetchVia(new H3().get("/issues/:id", ep), "/issues/1");

    expect(response.status).toBe(200);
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

  it("returns the OUTPUT of a text body from req.text(), the bytes as sent from arrayBuffer()", async () => {
    const Comment = z.string().trim().min(1);
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: { "text/plain": Comment } },

      handler: async (event) => [
        await event.req.text(),
        new TextDecoder().decode(await event.req.arrayBuffer()),
      ],
    });
    const res = await ep.fetch(request("/", { method: "POST", body: "  hello  " }));
    expect(await res.json()).toEqual(["hello", "  hello  "]);
    expect((await ep.fetch(request("/", { method: "POST", body: "  " }))).status).toBe(400);
  });

  it("refuses req.text() with a 500 when the text OUTPUT is no string", async () => {
    const Csv = z.string().transform((csv) => csv.split(","));
    const read = (reader: (event: H3Event) => unknown) =>
      defineEndpoint({ method: "POST", validate: { body: { "text/csv": Csv } }, handler: reader });
    const post = () =>
      request("/", { method: "POST", headers: { "content-type": "text/csv" }, body: "a,b" });
    const text = await read((event) => event.req.text()).fetch(post());
    expect(text.status).toBe(500);
    const body = await read((event) => getEndpointInput(event).body()).fetch(post());
    expect(await body.json()).toEqual(["a", "b"]);
  });

  it("returns a FormData of the OUTPUT of a form body from req.formData()", async () => {
    const Upload = z.object({
      title: z.string().trim(),
      note: z.string().optional(),
      tags: z.array(z.string().toUpperCase()),
      file: z.instanceof(File),
    });
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: { "multipart/form-data": Upload } },

      handler: async (event) => {
        const form = await event.req.formData();
        const file = form.get("file") as File;
        return {
          keys: [...form.keys()],
          title: form.get("title"),
          tags: form.getAll("tags"),
          file: [file.name, await file.text()],
          fresh: form !== (await event.req.formData()),
        };
      },
    });
    const form = new FormData();
    form.append("title", "  a  ");
    form.append("tags", "x");
    form.append("tags", "y");
    form.append("file", new Blob(["hello"]), "hello.txt");
    const res = await ep.fetch(request("/", { method: "POST", body: form }));
    expect(await res.json()).toEqual({
      keys: ["title", "tags", "tags", "file"],
      title: "a",
      tags: ["X", "Y"],
      file: ["hello.txt", "hello"],
      fresh: true,
    });
  });

  it("returns a FormData of the OUTPUT of a urlencoded body, empty for an absent one", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: {
        body: {
          "application/x-www-form-urlencoded": z.object({ q: z.string().trim() }).optional(),
        },
      },

      handler: async (event) => [...(await event.req.formData()).entries()],
    });
    const post = (body: string) =>
      request("/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      });
    expect(await (await ep.fetch(post("q=%20a%20"))).json()).toEqual([["q", "a"]]);
    expect(await (await ep.fetch(post(""))).json()).toEqual([]);
  });

  it("refuses req.formData() with a 500 when the form OUTPUT is no form fields", async () => {
    const read = (body: StandardSchemaV1) =>
      defineEndpoint({
        method: "POST",
        validate: { body: { "multipart/form-data": body } },

        handler: async (event) => [...(await event.req.formData()).keys()],
      });
    const post = () => {
      const form = new FormData();
      form.set("quantity", "3");
      return request("/", { method: "POST", body: form });
    };
    const coerced = read(z.object({ quantity: z.coerce.number() }));
    expect((await coerced.fetch(post())).status).toBe(500);
    const listed = read(z.object({ quantity: z.string() }).transform((fields) => [fields]));
    expect((await listed.fetch(post())).status).toBe(500);
    const nested = read(z.object({ quantity: z.string().transform((n) => ({ n })) }));
    expect((await nested.fetch(post())).status).toBe(500);
    const fields = read(z.object({ quantity: z.string() }));
    expect(await (await fields.fetch(post())).json()).toEqual(["quantity"]);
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

describe("event.req replaced in the handler", () => {
  const Strict = z.object({ n: z.number() }).strict();

  const limited = defineEndpoint({
    method: "POST",
    validate: { body: Strict },

    handler: async (event) => {
      assertBodySize(event, 64);
      return event.req.json();
    },
  });

  it("keeps validating the body behind h3's assertBodySize", async () => {
    const valid = await limited.fetch(request("/", json({ n: 1 })));
    expect(await valid.json()).toEqual({ n: 1 });
    const invalid = await limited.fetch(request("/", json({ n: "evil", admin: true })));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ message: "Validation failed" });
  });

  it("keeps h3's body size limit", async () => {
    const padded = `{"n":1${" ".repeat(100)}}`;
    const res = await limited.fetch(request("/", { ...json(null), body: padded }));
    expect(res.status).toBe(413);
  });

  it("validates the body of a request assigned to event.req", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Strict },

      handler: (event) => {
        const { url, headers } = event.req;
        const body = JSON.stringify({ n: "evil" });
        (event as { req: Request }).req = new Request(url, { method: "POST", headers, body });
        return event.req.json();
      },
    });
    const res = await ep.fetch(request("/", json({ n: 1 })));
    expect(res.status).toBe(400);
  });
});

describe("req.clone()", () => {
  const due = "2026-03-01";

  it("validates the body read from a clone, like the request itself", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },

      handler: async (event) => {
        const body = await event.req.clone().clone().json();
        return { due: body.due instanceof Date, original: (await event.req.json()).title };
      },
    });
    const ok = await ep.fetch(request("/", json({ title: "a", due })));
    expect(await ok.json()).toEqual({ due: true, original: "a" });
    const bad = await ep.fetch(request("/", json({ title: 1, due })));
    expect(bad.status).toBe(400);
  });

  it("refuses an invalid body read as text from a clone", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },

      handler: async (event) => event.req.clone().text(),
    });
    const res = await ep.fetch(request("/", json({ title: 1, due })));
    expect(res.status).toBe(400);
  });
});

describe("path param decoding", () => {
  const Name = z.object({ name: z.string() });

  function capture(): { validated: () => unknown; handler: (event: H3Event) => null } {
    let validated: unknown;
    return {
      validated: () => validated,
      handler: (event) => {
        validated = (event.context as { validated?: unknown }).validated;
        return null;
      },
    };
  }

  it("validates the raw params by default, as h3's getRouterParams reads them", async () => {
    const { validated, handler } = capture();
    let h3: unknown;
    const ep = defineEndpoint({
      validate: { params: Name },

      handler: (event) => {
        h3 = getRouterParams(event);
        return handler(event);
      },
    });
    await fetchVia(new H3().get("/files/:name", ep), "/files/a%20b%252e%C3%A9");
    expect(validated()).toEqual({ params: { name: "a%20b%252e%C3%A9" } });
    expect(validated()).toEqual({ params: h3 });
  });

  it("decodes params once with decodeParams: true, as h3's getRouterParams with decode", async () => {
    const { validated, handler } = capture();
    let raw: unknown;
    let h3: unknown;
    const ep = defineEndpoint({
      validate: { params: Name },
      decodeParams: true,

      handler: (event) => {
        raw = event.context.params;
        h3 = getRouterParams(event, { decode: true });
        return handler(event);
      },
    });
    await fetchVia(new H3().get("/files/:name", ep), "/files/a%20b%252e%C3%A9");
    expect(validated()).toEqual({ params: { name: "a b%2eé" } });
    expect(validated()).toEqual({ params: h3 });
    expect(raw).toEqual({ name: "a%20b%252e%C3%A9" });
  });

  it("keeps encoded path separators encoded", async () => {
    const { validated, handler } = capture();
    const ep = defineEndpoint({ validate: { params: Name }, decodeParams: true, handler });
    await fetchVia(new H3().get("/files/:name", ep), "/files/a%2Fb%5cc%20d");
    expect(validated()).toEqual({ params: { name: "a%2Fb%5cc d" } });
  });

  it("refuses a malformed escape as h3 does", async () => {
    const handler = vi.fn<() => null>(() => null);
    const ep = defineEndpoint({ validate: { params: Name }, decodeParams: true, handler });
    const strict = await fetchVia(new H3().get("/files/:name", ep), "/files/%E0");
    expect(strict.status).toBe(400);
    const ours = new H3({ allowMalformedURL: true, silent: true }).get("/files/:name", ep);
    const theirs = new H3({ allowMalformedURL: true, silent: true }).get(
      "/files/:name",
      async (event) => {
        await getValidatedRouterParams(event, Name, { decode: true });
        return null;
      },
    );
    const [a, b] = await Promise.all([
      fetchVia(ours, "/files/%E0"),
      fetchVia(theirs, "/files/%E0"),
    ]);
    expect(a.status).toBe(b.status);
    expect(await a.json()).toEqual(await b.json());
    expect(handler).not.toHaveBeenCalled();
  });

  it("validates the raw params with decodeParams: false", async () => {
    const { validated, handler } = capture();
    const ep = defineEndpoint({ validate: { params: Name }, decodeParams: false, handler });
    await fetchVia(new H3().get("/files/:name", ep), "/files/a%20b");
    expect(validated()).toEqual({ params: { name: "a%20b" } });
  });

  it("applies the multi-form setting to every method", async () => {
    const decoded = capture();
    const raw = capture();
    const app = new H3()
      .all(
        "/decoded/:name",
        defineEndpoint({
          validate: { params: Name },
          decodeParams: true,

          get: { handler: decoded.handler },
          delete: { handler: decoded.handler },
        }),
      )
      .all(
        "/raw/:name",
        defineEndpoint({ validate: { params: Name }, get: { handler: raw.handler } }),
      );
    await fetchVia(app, "/decoded/a%20b");
    expect(decoded.validated()).toEqual({ params: { name: "a b" } });
    await fetchVia(app, "/decoded/c%20d", { method: "DELETE" });
    expect(decoded.validated()).toEqual({ params: { name: "c d" } });
    await fetchVia(app, "/raw/a%20b");
    expect(raw.validated()).toEqual({ params: { name: "a%20b" } });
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
      body: expect.any(Function),
      req,
    });
  });

  it("reads h3's raw headers without inherited keys", async () => {
    let headers: Record<string, string> | undefined;
    const ep = defineEndpoint({
      handler: (event) => {
        headers = getEndpointInput(event).headers;
        return null;
      },
    });

    await ep.fetch(request("/"));

    expect("constructor" in headers!).toBe(false);
  });
});

describe("getEndpointInput body", () => {
  it("resolves to the OUTPUT of the matched schema, validated once with req.json()", async () => {
    const validate = vi.spyOn(Body["~standard"], "validate");
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },

      handler: async (event) => {
        const output = await getEndpointInput(event).body();
        expect(await event.req.json()).toBe(output);
        expect(await getEndpointInput(event).body()).toBe(output);
        return { isDate: output.due instanceof Date };
      },
    });
    const res = await ep.fetch(request("/", json({ title: "a", due: DATE })));
    expect(await res.json()).toEqual({ isDate: true });
    expect(validate).toHaveBeenCalledTimes(1);
    validate.mockRestore();
    expect((await ep.fetch(request("/", json({ title: 1 })))).status).toBe(400);
  });

  it("resolves to the OUTPUT of any media type, whatever its shape", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: {
        body: {
          "text/csv": z.string().transform((csv) => csv.trim().split(",")),
          "multipart/form-data": z.object({ quantity: z.coerce.number() }),
          "application/x-www-form-urlencoded": z.object({ tag: z.array(z.string()) }),
        },
      },

      handler: (event) => getEndpointInput(event).body(),
    });
    const csv = await ep.fetch(
      request("/", { method: "POST", headers: { "content-type": "text/csv" }, body: " a,b " }),
    );
    expect(await csv.json()).toEqual(["a", "b"]);
    const form = new FormData();
    form.set("quantity", "3");
    const multipart = await ep.fetch(request("/", { method: "POST", body: form }));
    expect(await multipart.json()).toEqual({ quantity: 3 });
    const params = new URLSearchParams([
      ["tag", "a"],
      ["tag", "b"],
    ]);
    const urlencoded = await ep.fetch(request("/", { method: "POST", body: params }));
    expect(await urlencoded.json()).toEqual({ tag: ["a", "b"] });
  });

  it("rejects a media type declared under raw.body with a 415", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: Body },
      raw: { body: { "application/octet-stream": true } },

      handler: (event) => getEndpointInput(event).body(),
    });
    const res = await ep.fetch(
      request("/", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: "x",
      }),
    );
    expect(res.status).toBe(415);
  });

  it("reads the request h3's assertBodySize assigns", async () => {
    const ep = defineEndpoint({
      method: "POST",
      validate: { body: z.object({ title: z.string() }) },

      handler: async (event) => {
        assertBodySize(event, 64);
        return getEndpointInput(event).body();
      },
    });
    expect(await (await ep.fetch(request("/", json({ title: "a" })))).json()).toEqual({
      title: "a",
    });
    expect((await ep.fetch(request("/", json({ title: "a".repeat(100) })))).status).toBe(413);
  });

  it("reads as h3's readBody without a body schema", async () => {
    const ep = defineEndpoint({
      method: "POST",
      middleware: [
        async (event) => {
          event.context.early = await getEndpointInput(event).body();
        },
      ],

      handler: async (event) => ({ early: event.context.early }),
    });
    const res = await ep.fetch(request("/", json({ due: DATE })));
    expect(await res.json()).toEqual({ early: { due: DATE } });
  });

  it("rejects in a middleware before the body schema validates, leaving the body to it", async () => {
    const errors: unknown[] = [];
    const tap: Middleware = async (event) => {
      await getEndpointInput(event)
        .body()
        .catch((error: unknown) => errors.push(error));
    };
    const inner = defineEndpoints({
      "/own": defineEndpoint({
        method: "POST",
        validate: { body: Body },
        middleware: [tap],

        handler: async (event) => (await getEndpointInput(event).body()).title,
      }),
      "/multi": defineEndpoint({
        post: { validate: { body: Body }, handler: () => null },
        put: { handler: () => null },
      }),
    });
    const app = new H3().register(defineEndpoints({ "/r": inner }, { middleware: [tap] }));
    const res = await fetchVia(app, "/r/own", json({ title: "a", due: DATE }));
    expect(await res.text()).toBe("a");
    await fetchVia(app, "/r/multi", json({ title: "a", due: DATE }));
    expect(errors).toHaveLength(3);
    for (const error of errors) {
      expect(error).toBeInstanceOf(TypeError);
      expect(String(error)).toMatch(/getEndpointInput: body\(\) is read in the handler/);
    }
    errors.length = 0;
    await fetchVia(app, "/r/multi", json({ title: "a" }, { method: "PUT" }));
    expect(errors).toEqual([]);
  });
});

describe("getEndpointInput params without a params schema", () => {
  function reading(): { params: () => unknown; read: (event: H3Event) => null } {
    let params: unknown;
    return {
      params: () => params,
      read: (event) => {
        params = getEndpointInput(event).params;
        return null;
      },
    };
  }

  it("keeps them raw by default, as h3's getRouterParams reads them", async () => {
    const { params, read } = reading();
    const ep = defineEndpoint({ handler: read });
    await fetchVia(new H3().get("/files/:name", ep), "/files/a%20b");
    expect(params()).toEqual({ name: "a%20b" });
  });

  it("decodes them with decodeParams: true, leaving context.params raw and context.validated without them", async () => {
    let context: H3Event["context"] | undefined;
    const ep = defineEndpoint({
      decodeParams: true,

      handler: (event) => {
        context = event.context;
        return getEndpointInput(event).params;
      },
    });
    const res = await fetchVia(new H3().get("/files/:name", ep), "/files/a%20b%2Fc");
    expect(await res.json()).toEqual({ name: "a b%2Fc" });
    expect(context?.params).toEqual({ name: "a%20b%2Fc" });
    expect(context?.validated).toEqual({});
  });

  it("keeps them raw with decodeParams: false", async () => {
    const { params, read } = reading();
    const ep = defineEndpoint({ decodeParams: false, handler: read });
    await fetchVia(new H3().get("/files/:name", ep), "/files/a%20b");
    expect(params()).toEqual({ name: "a%20b" });
  });

  it("applies the multi-form setting to every method", async () => {
    const decoded = reading();
    const raw = reading();
    const app = new H3()
      .all(
        "/decoded/:name",
        defineEndpoint({
          decodeParams: true,

          get: { handler: decoded.read },
          put: { handler: decoded.read },
        }),
      )
      .all("/raw/:name", defineEndpoint({ decodeParams: false, get: { handler: raw.read } }));
    await fetchVia(app, "/decoded/a%20b");
    expect(decoded.params()).toEqual({ name: "a b" });
    await fetchVia(app, "/decoded/c%20d", { method: "PUT" });
    expect(decoded.params()).toEqual({ name: "c d" });
    await fetchVia(app, "/raw/a%20b");
    expect(raw.params()).toEqual({ name: "a%20b" });
  });

  it("reads them by the same rule from endpoint middleware, before validation", async () => {
    const reads: [string, unknown][] = [];
    const tap =
      (label: string): Middleware =>
      (event) => {
        reads.push([label, getEndpointInput(event).params]);
      };
    const app = new H3()
      .get(
        "/single/:id",
        defineEndpoint({
          validate: { params: z.object({ id: z.string().transform((id) => id.toUpperCase()) }) },
          decodeParams: true,

          middleware: [tap("single")],

          handler: (event) => {
            reads.push(["handler", getEndpointInput(event).params]);
            return null;
          },
        }),
      )
      .all(
        "/raw/:id",
        defineEndpoint({
          decodeParams: false,

          middleware: [tap("raw:top")],

          get: { middleware: [tap("raw:method")], handler: () => null },
        }),
      )
      .all(
        "/decoded/:id",
        defineEndpoint({
          decodeParams: true,

          middleware: [tap("decoded:top")],

          put: { middleware: [tap("decoded:method")], handler: () => null },
        }),
      );
    await fetchVia(app, "/single/a%20b");
    await fetchVia(app, "/raw/a%20b");
    await fetchVia(app, "/decoded/a%20b", { method: "PUT" });
    expect(reads).toEqual([
      ["single", { id: "a b" }],
      ["handler", { id: "A B" }],
      ["raw:top", { id: "a%20b" }],
      ["raw:method", { id: "a%20b" }],
      ["decoded:top", { id: "a b" }],
      ["decoded:method", { id: "a b" }],
    ]);
  });

  it("reads them by the endpoint's own rule from record middleware", async () => {
    const reads: unknown[] = [];
    const tap: Middleware = (event) => {
      reads.push(getEndpointInput(event).params);
    };
    const handler = () => null;
    const inner = defineEndpoints({
      "/own/:id": defineEndpoint({ decodeParams: true, handler }),
      "/unset/:id": defineEndpoint({ handler }),
      "/multi/:id": defineEndpoint({ get: { handler } }),
      "/multi-own/:id": defineEndpoint({ decodeParams: true, put: { handler } }),
    });
    const app = new H3().register(defineEndpoints({ "/r": inner }, { middleware: [tap] }));
    await fetchVia(app, "/r/own/a%20b");
    await fetchVia(app, "/r/unset/a%20b");
    await fetchVia(app, "/r/multi/a%20b");
    await fetchVia(app, "/r/multi/a%20b", { method: "HEAD" });
    await fetchVia(app, "/r/multi-own/a%20b", { method: "PUT" });
    expect(reads).toEqual([
      { id: "a b" },
      { id: "a%20b" },
      { id: "a%20b" },
      { id: "a%20b" },
      { id: "a b" },
    ]);
  });

  it("keeps them raw for a plain h3 handler", async () => {
    const { params, read } = reading();
    await fetchVia(new H3().get("/files/:name", read), "/files/a%20b");
    expect(params()).toEqual({ name: "a%20b" });
  });
});

function capturing(handler: AnyEndpoint): { app: H3; errors: HTTPError[] } {
  const errors: HTTPError[] = [];
  const app = new H3({
    silent: true,
    onError: (error) => {
      errors.push(error);
    },
  }).all("/", handler);
  return { app, errors };
}

describe("multi-form dispatch", () => {
  it("runs the operation of the request method, whatever its case", async () => {
    const ep = defineEndpoint({
      get: { handler: () => "get" },
      patch: { handler: () => "patch" },
    });
    expect(await (await ep.fetch(request("/"))).text()).toBe("get");
    expect(await (await ep.fetch(request("/", { method: "patch" }))).text()).toBe("patch");
  });

  it("answers undeclared methods with 405 and Allow", async () => {
    const ep = defineEndpoint({ post: { handler: () => 1 }, get: { handler: () => 1 } });
    for (const method of ["PUT", "OPTIONS", "QUERY"]) {
      const res = await ep.fetch(request("/", { method }));
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST, GET, HEAD");
    }
    const withOptions = defineEndpoint({
      options: { handler: () => 1 },
      put: { handler: () => 1 },
    });
    const res = await withOptions.fetch(request("/", { method: "HEAD" }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("OPTIONS, PUT");
  });

  it("answers HEAD with GET unless HEAD is declared", async () => {
    const get = vi.fn<(event: H3Event) => string>((event) => {
      event.res.headers.set("x-ran", "get");
      return "body";
    });
    const head = await defineEndpoint({ get: { handler: get } }).fetch(
      request("/", { method: "HEAD" }),
    );
    expect(head.status).toBe(200);
    expect(head.headers.get("x-ran")).toBe("get");
    expect(await head.text()).toBe("");
    expect(get).toHaveBeenCalledOnce();

    const declared = defineEndpoint({
      get: { handler: get },
      head: {
        handler: (event) => {
          event.res.headers.set("x-ran", "head");
          return null;
        },
      },
    });
    const own = await declared.fetch(request("/", { method: "HEAD" }));
    expect(own.headers.get("x-ran")).toBe("head");
    const post = await declared.fetch(request("/", { method: "POST" }));
    expect(post.headers.get("allow")).toBe("GET, HEAD");
  });

  it("runs top-level middleware, then dispatches, then the method's middleware and validation", async () => {
    const calls: string[] = [];
    const layer =
      (name: string): Middleware =>
      async (event, next) => {
        calls.push(`${name}:${event.context.validated === undefined ? "raw" : "validated"}`);
        return next();
      };
    const ep = defineEndpoint({
      middleware: [layer("top")],

      get: {
        validate: { query: Query },
        middleware: [layer("get")],
        handler: (event) => {
          calls.push(`handler:${event.context.validated.query.limit}`);
          return "ok";
        },
      },
    });
    await ep.fetch(request("/?limit=5"));
    expect(calls).toEqual(["top:raw", "get:raw", "handler:5"]);

    calls.length = 0;
    expect((await ep.fetch(request("/", { method: "POST" }))).status).toBe(405);
    expect(calls).toEqual(["top:raw"]);

    calls.length = 0;
    expect((await ep.fetch(request("/?limit=500"))).status).toBe(400);
    expect(calls).toEqual(["top:raw", "get:raw"]);
  });

  it("validates the shared params and each method's own parts", async () => {
    const ep = defineEndpoint({
      validate: { params: Params },

      get: { handler: (event) => event.context.validated.params },
      put: {
        validate: { body: Body, onError: () => ({ status: 422 }) },
        handler: async (event) => ({
          params: event.context.validated.params,
          due: (await event.req.json()).due instanceof Date,
        }),
      },
    });
    const app = new H3().all("/issues/:id", ep);
    expect(await (await fetchVia(app, "/issues/7")).json()).toEqual({ id: 7 });
    expect((await fetchVia(app, "/issues/x")).status).toBe(400);
    const put = await fetchVia(
      app,
      "/issues/7",
      json({ title: "a", due: DATE }, { method: "PUT" }),
    );
    expect(await put.json()).toEqual({ params: { id: 7 }, due: true });
    const invalid = await fetchVia(app, "/issues/7", json({ title: 1 }, { method: "PUT" }));
    expect(invalid.status).toBe(422);
  });
});

describe("multi-form shared validate", () => {
  const Page = z.object({ page: z.coerce.number().int() });
  const User = z.object({ id: z.number(), name: z.string() });
  const NotFound = z.object({ message: z.string() });
  const Gone = z.object({ code: z.number() });

  it("validates the shared query and headers for a method without its own", async () => {
    const ep = defineEndpoint({
      validate: { query: Query, headers: Headers },

      get: {
        handler: (event) => {
          const { query, headers } = getEndpointInput(event);
          return { query, headers };
        },
      },
    });
    const ok = await ep.fetch(request("/?limit=5", { headers: { "x-tenant": "acme" } }));
    expect(await ok.json()).toEqual({ query: { limit: 5 }, headers: { "x-tenant": "ACME" } });
    const tooMany = await ep.fetch(request("/?limit=500", { headers: { "x-tenant": "a" } }));
    expect(tooMany.status).toBe(400);
    expect((await ep.fetch(request("/?limit=5"))).status).toBe(400);
  });

  it("replaces the shared query with a method's own", async () => {
    const ep = defineEndpoint({
      validate: { query: Query },

      get: { handler: (event) => getEndpointInput(event).query },
      delete: { validate: { query: Page }, handler: (event) => getEndpointInput(event).query },
    });
    expect(await (await ep.fetch(request("/?limit=5"))).json()).toEqual({ limit: 5 });
    const own = await ep.fetch(request("/?page=2&limit=500", { method: "DELETE" }));
    expect(own.status).toBe(200);
    expect(await own.json()).toEqual({ page: 2 });
    expect((await ep.fetch(request("/?limit=5", { method: "DELETE" }))).status).toBe(400);
  });

  it("answers with the shared onError, a method's own one winning", async () => {
    const ep = defineEndpoint({
      validate: { query: Query, onError: () => ({ status: 422 }) },

      get: { handler: () => null },
      put: { validate: { onError: () => ({ status: 409 }) }, handler: () => null },
    });
    expect((await ep.fetch(request("/?limit=500"))).status).toBe(422);
    expect((await ep.fetch(request("/?limit=500", { method: "PUT" }))).status).toBe(409);
  });

  it("validates the response against the merged statuses, the method's schema winning", async () => {
    const answer = (event: H3Event) => {
      const missing = event.url.searchParams.has("missing");
      event.res.status = missing ? 404 : 200;
      return missing
        ? { message: "Not found", code: 1, extra: "dropped" }
        : { id: 1, name: "ada", extra: "dropped" };
    };
    const ep = defineEndpoint({
      validate: { response: { 404: NotFound } },

      get: { validate: { response: User }, handler: answer },
      put: { validate: { response: { 200: User, 404: Gone } }, handler: answer },
    });
    expect(await (await ep.fetch(request("/"))).json()).toEqual({ id: 1, name: "ada" });
    const missing = await ep.fetch(request("/?missing"));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ message: "Not found" });
    const own = await ep.fetch(request("/?missing", { method: "PUT" }));
    expect(own.status).toBe(404);
    expect(await own.json()).toEqual({ code: 1 });
  });
});

describe("response validation", () => {
  const User = z.object({ id: z.number().max(10), name: z.string() });
  const Created = z.object({ id: z.number(), created: z.literal(true) });

  it("sends the OUTPUT of the schema of the responded status", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: { response: User },

      handler: () => ({ id: 1, name: "ada", password: "secret" }),
    });
    expect(await (await ep.fetch(request("/"))).json()).toEqual({ id: 1, name: "ada" });
  });

  it("validates against the status set on event.res, and refuses a plain value for an undeclared one", async () => {
    const { app, errors } = capturing(
      defineEndpoint({
        method: "POST",
        validate: { response: { 201: Created } },

        handler: (event) => {
          const missing = event.url.searchParams.has("missing");
          event.res.status = missing ? 404 : 201;
          return { id: 1, created: true as const, extra: "dropped" };
        },
      }),
    );
    const created = await fetchVia(app, "/", { method: "POST" });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ id: 1, created: true });
    const missing = await fetchVia(app, "/?missing", { method: "POST" });
    expect(missing.status).toBe(500);
    expect(JSON.stringify(await missing.json())).not.toContain("dropped");
    expect(errors[0]?.message).toMatch(
      /returned a plain value for status 404, which validate\.response does not declare/,
    );
  });

  it("passes a Response for an undeclared status, and anything for a raw one", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: { response: { 200: Created } },
      raw: { response: { 202: { "text/plain": true } } },

      handler: (event) => {
        const mode = event.url.searchParams.get("mode");
        if (mode === "response") return new Response("gone", { status: 410 });
        event.res.status = 202;
        return "chunk" as never;
      },
    });
    const gone = await ep.fetch(request("/?mode=response"));
    expect(gone.status).toBe(410);
    expect(await gone.text()).toBe("gone");
    const streamed = await ep.fetch(request("/"));
    expect(streamed.status).toBe(202);
    expect(await streamed.text()).toBe("chunk");
  });

  it("answers an invalid response with an opaque 500, keeping the issues server-side", async () => {
    const onError = vi.fn<ValidationErrorHook>(() => ({ status: 422 }));
    const { app, errors } = capturing(
      defineEndpoint({
        method: "GET",
        validate: { response: User, onError },

        handler: () => ({ id: 99, name: "ada" }),
      }),
    );
    const res = await fetchVia(app, "/");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: 500, unhandled: true, message: "HTTPError" });
    expect(onError).not.toHaveBeenCalled();
    expect(errors[0]?.message).toBe("Response validation failed");
    expect(errors[0]?.data).toMatchObject({ status: 200, issues: [{ path: ["id"] }] });
  });

  it("refuses a Response for a validated status, and passes others through", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: { response: { 200: User, 201: User } },
      raw: { response: { 201: { "application/x-ndjson": true } } },

      handler: (event) => {
        const status = Number(event.url.searchParams.get("status"));
        return new Response("{}", { status, headers: { "content-type": "application/json" } });
      },
    });
    const { app, errors } = capturing(ep);
    const res = await fetchVia(app, "/?status=200");
    expect(res.status).toBe(500);
    expect(errors[0]?.message).toMatch(
      /returned a Response for status 200, which validate\.response declares/,
    );
    expect((await fetchVia(app, "/?status=201")).status).toBe(201);
    expect((await fetchVia(app, "/?status=302")).status).toBe(302);
  });

  it("refuses a stream for a validated status, and passes raw statuses through", async () => {
    const ndjson = () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"id":99}\n'));
          controller.close();
        },
      });
    async function* lines() {
      yield new TextEncoder().encode("a\n");
    }
    const sources = {
      stream: ndjson,
      blob: () => new Blob(["x"]),
      iterable: lines,
    } as const;
    const ep = defineEndpoint({
      method: "GET",
      validate: { response: { 200: User } },
      raw: { response: { 206: { "application/x-ndjson": true } } },

      handler: (event) => {
        event.res.status = Number(event.url.searchParams.get("status"));
        return sources[event.url.searchParams.get("kind") as keyof typeof sources]();
      },
    });
    const { app, errors } = capturing(ep);
    for (const kind of Object.keys(sources)) {
      expect((await fetchVia(app, `/?status=200&kind=${kind}`)).status).toBe(500);
    }
    expect(errors.map((error) => error.message)).toEqual(
      Array(3).fill(
        "defineEndpoint: the handler returned a stream for status 200, which validate.response declares: return a plain value, or declare the status under raw.response",
      ),
    );
    const streamed = await fetchVia(app, "/?status=206&kind=stream");
    expect(streamed.status).toBe(206);
    expect(await streamed.text()).toBe('{"id":99}\n');
    expect(await (await fetchVia(app, "/?status=202&kind=blob")).text()).toBe("x");
  });

  it("accepts h3's noContent() for a declared 204 whose schema accepts no body", async () => {
    const ep = defineEndpoint({
      method: "DELETE",
      validate: { response: { 200: User, 204: z.null() } },

      handler: () => noContent(),
    });
    const res = await ep.fetch(request("/", { method: "DELETE" }));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
  });

  it("validates a Response without body as null, as Fetch reads its body", async () => {
    const ep = (schema: StandardSchemaV1) =>
      defineEndpoint({
        method: "POST",
        validate: { response: { 202: schema } },

        handler: () => new Response(null, { status: 202 }),
      });
    expect((await ep(z.null()).fetch(request("/", { method: "POST" }))).status).toBe(202);
    expect((await ep(z.undefined()).fetch(request("/", { method: "POST" }))).status).toBe(500);
  });

  it("validates a redirect's body as null: h3's redirect() note, Response.redirect(), a bare 302", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: { response: { 200: User, 302: z.null(), 303: z.object({ to: z.string() }) } },

      handler: (event) => {
        const kind = event.url.searchParams.get("kind");
        if (kind === "h3") return redirect("/next");
        if (kind === "fetch") return Response.redirect("http://localhost/next", 302);
        if (kind === "data") return redirect("/next", 303);
        if (kind === "unlocated") return new Response("<p>moved</p>", { status: 302 });
        event.res.status = 302;
        event.res.headers.set("location", "/next");
        return null;
      },
    });
    const { app, errors } = capturing(ep);
    for (const kind of ["h3", "fetch", "bare"]) {
      const res = await fetchVia(app, `/?kind=${kind}`);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toMatch(/\/next$/);
    }
    expect((await fetchVia(app, "/?kind=data")).status).toBe(500);
    expect((await fetchVia(app, "/?kind=unlocated")).status).toBe(500);
    expect(errors.map((error) => error.message)).toEqual([
      "Response validation failed",
      expect.stringMatching(
        /returned a Response for status 302, which validate\.response declares/,
      ),
    ]);
  });

  it("reads the status of an HTTPResponse from another h3 copy, as h3 does", async () => {
    const ep = defineEndpoint({
      method: "DELETE",
      validate: { response: { 200: User } },

      // The `#private` field of h3's HTTPResponse type tells the copies apart, its runtime marker does not.
      handler: () => otherNoContent() as unknown as HTTPResponse,
    });
    const res = await ep.fetch(request("/", { method: "DELETE" }));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
  });

  it("validates a bodyless Response against the schema of its status", async () => {
    const { app, errors } = capturing(
      defineEndpoint({
        method: "GET",
        validate: { response: { 200: User } },

        handler: () => new Response(null),
      }),
    );
    expect((await fetchVia(app, "/")).status).toBe(500);
    expect(errors[0]?.message).toBe("Response validation failed");
  });

  it("validates the response of each multi-form operation", async () => {
    const ep = defineEndpoint({
      get: { validate: { response: User }, handler: () => ({ id: 1, name: "a", role: "x" }) },
      post: { handler: () => ({ id: 1, name: "a", role: "x" }) },
    });
    expect(await (await ep.fetch(request("/"))).json()).toEqual({ id: 1, name: "a" });
    expect(await (await ep.fetch(request("/", { method: "POST" }))).json()).toEqual({
      id: 1,
      name: "a",
      role: "x",
    });
  });
});

describe.each<[string, (key: string) => StandardSchemaV1]>([
  [
    "zod",
    (key) => z.object({ [key]: z.string() }).refine(async (value) => value[key] !== "bad", key),
  ],
  [
    "valibot",
    (key) =>
      v.objectAsync({
        [key]: v.pipeAsync(
          v.string(),
          v.checkAsync(async (value) => value !== "bad", key),
        ),
      }),
  ],
])("async %s schemas", (_, schema) => {
  const app = new H3({ silent: true }).all(
    "/items/:id",
    defineEndpoint({
      validate: {
        params: schema("id"),
        query: schema("q"),
        headers: schema("x-tag"),
        body: schema("title"),
        response: schema("title"),
      },

      handler: async (event) => {
        const { title } = (await event.req.json()) as { title: string };
        return { title: title === "sent" ? "bad" : title };
      },
    }),
  );
  const call = (
    path: string,
    { tag = "ok", title = "ok" }: { tag?: string; title?: string } = {},
  ) =>
    fetchVia(
      app,
      path,
      json({ title }, { headers: { "content-type": "application/json", "x-tag": tag } }),
    );

  it("passes every part that resolves valid", async () => {
    const res = await call("/items/ok?q=ok");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ title: "ok" });
  });

  it.each([
    ["params", "/items/bad?q=ok", {}],
    ["query", "/items/ok?q=bad", {}],
    ["headers", "/items/ok?q=ok", { tag: "bad" }],
    ["body", "/items/ok?q=ok", { title: "bad" }],
  ] as const)("refuses %s that resolve invalid with a 400", async (_part, path, init) => {
    const res = await call(path, init);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ data: { message: "Validation failed" } });
  });

  it("answers an invalid response with the opaque 500", async () => {
    const res = await call("/items/ok?q=ok", { title: "sent" });
    expect(res.status).toBe(500);
    expect(await res.json()).not.toHaveProperty("data");
  });

  it("dispatches multi-form methods validated by async schemas", async () => {
    const multi = new H3().all(
      "/items/:id",
      defineEndpoint({
        validate: { params: schema("id") },

        get: {
          validate: { query: schema("q") },
          handler: (event) => event.context.validated,
        },
        post: {
          validate: { body: schema("title") },
          handler: async (event) => event.req.json(),
        },
      }),
    );
    const get = await fetchVia(multi, "/items/ok?q=ok");
    expect(await get.json()).toEqual({ params: { id: "ok" }, query: { q: "ok" } });
    expect((await fetchVia(multi, "/items/ok?q=bad")).status).toBe(400);
    expect((await fetchVia(multi, "/items/bad?q=ok")).status).toBe(400);
    const post = await fetchVia(multi, "/items/ok", json({ title: "ok" }));
    expect(await post.json()).toEqual({ title: "ok" });
    expect((await fetchVia(multi, "/items/ok", json({ title: "bad" }))).status).toBe(400);
  });
});

describe("response headers validation", () => {
  const Location = z.object({ location: z.string().min(1) });
  const Item = z.object({ id: z.number() });

  it("validates the Location of every redirect form", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: { response: { 302: { headers: Location, body: z.null() } } },

      handler: (event) => {
        switch (event.url.searchParams.get("kind")) {
          case "h3":
            return redirect("/next");
          case "back":
            return redirectBack(event, { fallback: "/next" });
          case "fetch":
            return Response.redirect("http://localhost/next", 302);
          case "empty":
            event.res.headers.set("location", "");
            return new Response(null, { status: 302 });
          case "unlocated":
            return noContent(302);
        }
        event.res.status = 302;
        event.res.headers.set("location", "/next");
        return null;
      },
    });
    const { app, errors } = capturing(ep);
    for (const kind of ["h3", "back", "fetch", "plain"]) {
      expect((await fetchVia(app, `/?kind=${kind}`)).status).toBe(302);
    }
    for (const kind of ["empty", "unlocated"]) {
      expect((await fetchVia(app, `/?kind=${kind}`)).status).toBe(500);
    }
    expect(errors.map(({ data }) => (data as { part: string }).part)).toEqual([
      "headers",
      "headers",
    ]);
  });

  it("validates the headers a plain value is sent with, without changing them", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: {
        response: {
          200: {
            headers: z.object({ etag: z.string().transform((etag) => etag.toUpperCase()) }),
            body: Item,
          },
        },
      },

      handler: (event) => {
        if (event.url.searchParams.has("tagged")) event.res.headers.set("etag", '"v1"');
        return { id: 1 };
      },
    });
    const tagged = await ep.fetch(request("/?tagged"));
    expect([tagged.status, tagged.headers.get("etag")]).toEqual([200, '"v1"']);
    expect((await ep.fetch(request("/"))).status).toBe(500);
  });

  it("validates set-cookie as the list of cookies sent", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: {
        response: {
          200: { headers: z.object({ "set-cookie": z.array(z.string()).length(2) }), body: Item },
        },
      },

      handler: (event) => {
        event.res.headers.append("set-cookie", "a=1");
        event.res.headers.append("set-cookie", "b=2");
        return { id: 1 };
      },
    });
    expect((await ep.fetch(request("/"))).headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });

  it("validates a header named __proto__ as any other header", async () => {
    const ProtoHeader: StandardSchemaV1<Record<string, string>> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value) =>
          Object.hasOwn(value as object, "__proto__")
            ? { value: value as Record<string, string> }
            : { issues: [{ message: "no __proto__ header" }] },
      },
    };
    const ep = defineEndpoint({
      method: "GET",
      validate: {
        response: {
          200: { headers: ProtoHeader, body: Item },
        },
      },

      handler: (event) => {
        if (event.url.searchParams.has("sent")) event.res.headers.set("__proto__", "x");
        return { id: 1 };
      },
    });
    expect((await ep.fetch(request("/?sent"))).status).toBe(200);
    expect((await ep.fetch(request("/"))).status).toBe(500);
  });

  it("reads an absent response header named after an Object.prototype member as absent", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: {
        response: {
          200: { headers: z.object({ constructor: z.string().optional() }), body: Item },
        },
      },

      handler: () => ({ id: 1 }),
    });

    const response = await ep.fetch(request("/"));

    expect(response.status).toBe(200);
  });

  it("reads a Response from status 400 with event.res.errHeaders, as h3 sends it", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: {
        response: {
          429: { headers: z.object({ "retry-after": z.coerce.number().int().positive() }) },
        },
      },

      handler: (event) => {
        const kind = event.url.searchParams.get("kind");
        if (kind === "err") event.res.errHeaders.set("retry-after", "120");
        else event.res.headers.set("retry-after", "120");
        return kind === "http"
          ? new HTTPResponse(null, { status: 429 })
          : new Response(null, { status: 429 });
      },
    });
    const { app } = capturing(ep);
    expect((await fetchVia(app, "/?kind=err")).status).toBe(429);
    expect((await fetchVia(app, "/?kind=http")).status).toBe(429);
    expect((await fetchVia(app, "/?kind=res")).status).toBe(500);
  });

  it("refuses a plain value for a status declaring headers without a body", async () => {
    const ep = defineEndpoint({
      method: "GET",
      validate: { response: { 200: { headers: z.object({ etag: z.string() }) } } },

      handler: (event) => {
        event.res.headers.set("etag", '"v1"');
        return (
          event.url.searchParams.has("plain") ? { id: 1 } : Response.json({ id: 1 })
        ) as Response;
      },
    });
    const { app, errors } = capturing(ep);
    expect((await fetchVia(app, "/")).status).toBe(200);
    expect((await fetchVia(app, "/?plain")).status).toBe(500);
    expect(errors[0]?.message).toMatch(/declares without a body schema: declare its body/);
  });

  it("takes any body with an unknown schema, and none with a never schema", async () => {
    const ep = (body: StandardSchemaV1) =>
      capturing(
        defineEndpoint({
          method: "GET",
          validate: { response: { 200: { headers: z.object({ etag: z.string() }), body } } },

          handler: (event) => {
            event.res.headers.set("etag", '"v1"');
            return { anything: true } as never;
          },
        }),
      ).app;
    expect((await fetchVia(ep(z.unknown()), "/")).status).toBe(200);
    expect((await fetchVia(ep(z.never()), "/")).status).toBe(500);
  });

  it("replaces a shared status whole with the method's own", async () => {
    const ep = defineEndpoint({
      validate: { response: { 302: { headers: Location, body: z.null() } } },

      get: { validate: { response: { 302: z.null() } }, handler: () => noContent(302) },
      post: { handler: () => noContent(302) },
    });
    const { app } = capturing(ep);
    expect((await fetchVia(app, "/")).status).toBe(302);
    expect((await fetchVia(app, "/", { method: "POST" })).status).toBe(500);
  });
});

describe("raw bodies and statuses", () => {
  it("answers 415 for a body outside the raw media types, reading the raw one", async () => {
    const ep = defineEndpoint({
      method: "PUT",
      validate: { response: { 201: z.object({ size: z.number() }) } },
      raw: { body: { "image/*": true } },

      handler: async (event) => {
        event.res.status = 201;
        return { size: (await event.req.arrayBuffer()).byteLength };
      },
    });
    const image = await ep.fetch(
      request("/", { method: "PUT", headers: { "content-type": "image/png" }, body: "png" }),
    );
    expect([image.status, await image.json()]).toEqual([201, { size: 3 }]);
    expect((await ep.fetch(request("/", { ...json({}), method: "PUT" }))).status).toBe(415);
  });

  it("sends h3's event stream for a raw text/event-stream status", async () => {
    const ep = defineEndpoint({
      method: "GET",
      raw: { response: { 200: { "text/event-stream": true } } },

      handler: (event) => {
        const stream = new EventStream(event);
        void stream.push({ event: "tick", data: "1" }).then(() => stream.close());
        return stream;
      },
    });
    const res = await ep.fetch(request("/"));
    expect([res.status, res.headers.get("content-type")]).toEqual([200, "text/event-stream"]);
    expect(await res.text()).toBe("event: tick\ndata: 1\n\n");
  });
});
