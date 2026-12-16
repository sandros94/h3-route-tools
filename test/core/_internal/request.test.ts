import { assertBodySize, H3, HTTPError, setCookie } from "h3";
import type { H3Event } from "h3";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import {
  defineEndpoint,
  getEndpointDefinition,
  getEndpointInput,
} from "../../../src/core/index.ts";
import type { BodyParser, InferRoutes } from "../../../src/core/index.ts";

const Content = z.object({ id: z.string().transform(Number) });

function post(body = '{"id":"42"}') {
  return new Request("https://example.test/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

describe("createBodyReader", () => {
  it("parses the current request once, with the original h3 event, only on the first read", async () => {
    let original: H3Event | undefined;
    let calls = 0;
    const endpoint = defineEndpoint({
      method: "POST",
      validate: {
        body: {
          "application/json": {
            schema: Content,
            async parse(req, event) {
              calls++;
              expectTypeOf(req).toEqualTypeOf<Request>();
              expectTypeOf(event).toEqualTypeOf<H3Event>();
              expect(req).toBe(event.req);
              expect(event).toBe(original);
              expect("validated" in event).toBe(false);
              setCookie(event, "parsed", "yes");
              return JSON.parse(await req.text()) as unknown;
            },
          },
        },
      },

      middleware: [
        async (event, next) => {
          const { body } = event.validated;
          expect(calls).toBe(0);
          expect(event.req.bodyUsed).toBe(false);
          assertBodySize(event, 100);
          const first = body();
          expect(first).toBe(getEndpointInput(event).body());
          expectTypeOf(first).toEqualTypeOf<Promise<{ id: number }>>();
          return next();
        },
      ],

      handler: async (event) => {
        expect(event.req).toBe(original?.req);
        const result = await event.validated.body();
        expectTypeOf(result).toEqualTypeOf<{ id: number }>();
        return result;
      },
    });
    const app = new H3()
      .use((event) => {
        original = event;
      })
      .post("/", endpoint);
    const response = await app.fetch(post());
    expect(await response.json()).toEqual({ id: 42 });
    expect(response.headers.get("set-cookie")).toContain("parsed=yes");
    expect(calls).toBe(1);
    expect(getEndpointDefinition(endpoint).operations.POST.body?.["application/json"]).toBe(
      Content,
    );
    type Body = InferRoutes<{ "/": typeof endpoint }>["/"]["POST"]["body"];
    expectTypeOf<{ id: string }>().toExtend<Body["application/json"]>();
    expectTypeOf<{ id: number }>().not.toExtend<Body["application/json"]>();
  });

  it("shares failures and preserves explicit HTTP errors, not an ordinary parser's HTTP details", async () => {
    for (const cause of [
      new HTTPError({ status: 403 }),
      Object.assign(new Error("private"), { status: 401 }),
    ]) {
      const parse = vi.fn<BodyParser<z.input<typeof Content>>>(() => Promise.reject(cause));
      const endpoint = defineEndpoint({
        post: {
          validate: { body: { "application/json": { schema: Content, parse } } },
          handler: async ({ validated }) => {
            const first = validated.body();
            await first.catch(() => {});
            expect(validated.body()).toBe(first);
            return first;
          },
        },
      });
      const response = await new H3({ silent: true }).post("/", endpoint).fetch(post());
      expect(response.status).toBe(cause instanceof HTTPError ? 403 : 500);
      expect(parse).toHaveBeenCalledOnce();
    }
  });

  it("reads a streaming parser's first chunk without draining the rest", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: {
        body: {
          "application/octet-stream": {
            schema: z.number(),
            async parse(req) {
              const reader = req.body!.getReader();
              const { value } = await reader.read();
              await reader.cancel();
              return value?.length;
            },
          },
        },
      },

      handler: (event) => event.validated.body(),
    });
    const response = await endpoint.fetch(
      new Request("https://example.test/", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array(8)) }),
        duplex: "half",
      } as RequestInit),
    );
    expect(await response.text()).toBe("8");
  });

  it("rejects malformed multipart input before validating its fields", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      validate: { body: { "multipart/form-data": z.unknown() } },

      handler: (event) => event.validated.body(),
    });
    const response = await endpoint.fetch(
      new Request("https://example.test/", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        body: "not a form",
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: "Invalid form data body" });
  });

  it("validates parser output and only calls the matched parser", async () => {
    const parse = vi.fn<BodyParser>(() => ({ id: false }));
    const endpoint = defineEndpoint({
      post: {
        validate: {
          body: { "application/json": { schema: Content, parse }, "text/*": z.string() },
        },
        handler: (event) => event.validated.body(),
      },
    });
    expect((await endpoint.fetch(post())).status).toBe(400);
    const text = await endpoint.fetch(
      new Request("https://example.test/", { method: "POST", body: "ok" }),
    );
    expect(await text.text()).toBe("ok");
    expect(parse).toHaveBeenCalledOnce();
  });
});
