import { once } from "node:events";
import { createServer } from "node:http";

import type { StandardSchemaV1 } from "@standard-schema/spec";
import { getWebSocketHooks } from "crossws";
import nodeAdapter from "crossws/adapters/node";
import { H3, HTTPError, defineJsonRpcHandler } from "h3";
import type { H3Event, WebSocketPeer } from "h3";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import {
  JSONRPCError,
  defineJSONRPCEndpoint,
  defineJSONRPCMethod,
} from "../../src/core/json-rpc.ts";
import type {
  InferJSONRPCMethods,
  JSONRPCFailure,
  JSONRPCMiddleware,
  JSONValue,
} from "../../src/core/json-rpc.ts";

const Lookup = z.object({ id: z.string().regex(/^\d+$/) }).transform(({ id }) => Number(id));
const invalidParams = { code: -32602, message: "Invalid params" };
const internalError = { code: -32603, message: "Internal error" };
const invalidRequest = { code: -32600, message: "Invalid Request" };
const notFound = { code: -32601, message: "Method not found" };
const tooLarge = { code: -32010, message: "Batch request too large", data: { limit: 1 } };
const denied = { code: 1001, message: "Denied", data: { reason: "private room" } };
const ping = defineJSONRPCMethod({ handler() {} });

describe("defineJSONRPCMethod", () => {
  it("keeps reusable schema outputs, named client inputs and transport constraints distinct", async () => {
    const validate = { params: Lookup, result: z.stringbool() };
    const lookup = defineJSONRPCMethod({
      validate,
      handler({ params, method, id }, event: H3Event) {
        expectTypeOf(params).toEqualTypeOf<number>();
        expect([method, id, params, event.url.pathname]).toEqual(["issues.lookup", 0, 7, "/rpc"]);
        return "false";
      },
    });
    const page = defineJSONRPCMethod({
      validate: { params: v.optional(v.object({ limit: v.number() }), { limit: 10 }) },
      handler: ({ params }) => params.limit,
    });
    const methods = { "issues.lookup": lookup, page, ping };
    const endpoint = defineJSONRPCEndpoint({ methods });
    type Methods = InferJSONRPCMethods<typeof endpoint>;
    expectTypeOf<Methods>().toEqualTypeOf<InferJSONRPCMethods<typeof methods>>();
    expectTypeOf<Methods["issues.lookup"]>().toEqualTypeOf<{
      params: { id: string };
      result: boolean;
    }>();
    expectTypeOf<Methods["page"]>().toEqualTypeOf<{ params?: { limit: number }; result: number }>();
    expectTypeOf<Methods["ping"]["result"]>().toEqualTypeOf<null>();
    const app = new H3().post("/rpc", endpoint);
    expect(
      await (
        await post(app, [
          call("issues.lookup", 0, { id: "007" }),
          call("page", null),
          call("page", 1, { limit: 0 }),
          call("page", 2, {}),
          call("ping", 3),
        ])
      ).json(),
    ).toEqual([
      success(0, false),
      success(null, 10),
      success(1, 0),
      error(2, invalidParams),
      success(3, null),
    ]);
    // @ts-expect-error An HTTP-only definition cannot receive a WebSocket peer.
    defineJSONRPCEndpoint({ methods }, { transport: "websocket" });
    // @ts-expect-error The schema consumes a string, not its boolean output.
    defineJSONRPCMethod({ validate, handler: () => true });
    // @ts-expect-error Inline handlers follow the same contract.
    defineJSONRPCEndpoint({ methods: { test: { validate, handler: () => true } } });
    // @ts-expect-error Middleware supplies the result schema's string input, not its boolean output.
    defineJSONRPCMethod({ validate, middleware: [() => true], handler: () => "true" });
  });
});

describe("defineJSONRPCEndpoint", () => {
  it("infers an endpoint with only unvalidated inline handlers and preserves plain error-shaped data", async () => {
    const endpoint = defineJSONRPCEndpoint({
      methods: {
        echo: {
          handler({ method, params }, event) {
            expectTypeOf(method).toEqualTypeOf<"echo">();
            expectTypeOf(event).toEqualTypeOf<H3Event>();
            return { name: method, code: 1, message: JSON.stringify(params) };
          },
        },
      },
    });
    type Methods = InferJSONRPCMethods<typeof endpoint>;
    expectTypeOf<keyof Methods>().toEqualTypeOf<"echo">();
    expectTypeOf<Methods["echo"]["result"]>().toEqualTypeOf<{
      name: "echo";
      code: number;
      message: string;
    }>();
    const app = new H3().post("/rpc", endpoint);
    const response = await post(app, call("echo", 1, [1]));
    expect(await response.json()).toEqual(success(1, { name: "echo", code: 1, message: "[1]" }));
  });

  it("runs route middleware once, then narrows shared middleware to the effective params of each valid call", async () => {
    const log: string[] = [];
    const lookupCalls: unknown[] = [];
    const endpoint = defineJSONRPCEndpoint(
      {
        middleware: [
          async (call, event, next) => {
            expectTypeOf(event).toEqualTypeOf<H3Event>();
            if (call.method === "lookup") {
              expectTypeOf(call.params).toEqualTypeOf<number>();
              lookupCalls.push(call);
            }
            log.push(call.method);
            await next();
          },
        ],
        methods: {
          lookup: {
            validate: { params: Lookup },
            middleware: [
              (call, event) => {
                expectTypeOf(call.params).toEqualTypeOf<number>();
                log.push(`method:${event.url.pathname}`);
              },
            ],
            handler({ params }, event) {
              expectTypeOf(event).toEqualTypeOf<H3Event>();
              log.push("handler");
              return params;
            },
          },
          raw: {
            handler({ params }) {
              return params;
            },
          },
          missing: {
            validate: { params: z.object({}).transform(() => undefined) },
            handler({ params }) {
              expectTypeOf(params).toBeUndefined();
              return params;
            },
          },
          nil: {
            validate: { params: z.object({}).transform(() => null) },
            handler({ params }) {
              return params;
            },
          },
        },
      },
      {
        middleware: [
          (event) => {
            log.push(event.req.method);
          },
        ],
      },
    );
    type Methods = InferJSONRPCMethods<typeof endpoint>;
    expectTypeOf<Methods["lookup"]>().toEqualTypeOf<{ params: { id: string }; result: number }>();
    const app = new H3().post("/rpc", endpoint);
    expect(
      await (
        await post(app, [
          call("lookup", 1, { id: "007" }),
          call("lookup", 2, {}),
          call("raw", 3, [false]),
          call("missing", 4, {}),
          call("nil", 5, {}),
        ])
      ).json(),
    ).toEqual([
      success(1, 7),
      error(2, invalidParams),
      success(3, [false]),
      success(4, null),
      success(5, null),
    ]);
    expect(lookupCalls).toEqual([{ method: "lookup", params: 7, id: 1 }]);
    expect(log[0]).toBe("POST");
    expect(log.filter((x) => !["raw", "missing", "nil"].includes(x))).toEqual([
      "POST",
      "lookup",
      "method:/rpc",
      "handler",
    ]);
    expect(log).toHaveLength(7);
  });

  it("checks replacements against the handler without widening the inferred result", async () => {
    const count = defineJSONRPCMethod({
      middleware: [({ id }) => (id === 1 ? 0 : undefined)],
      handler: async () => 42,
    });
    const methods = { count, title: { handler: () => "Issues" } };
    const forward: JSONRPCMiddleware = (_call, _event, next) => next();
    const rpc = defineJSONRPCEndpoint({
      middleware: [forward, async (_call, _event, next) => await next()],
      methods,
    });
    type Methods = InferJSONRPCMethods<typeof rpc>;
    expectTypeOf<Methods["count"]["result"]>().toEqualTypeOf<number>();
    expectTypeOf<Methods["title"]["result"]>().toEqualTypeOf<string>();
    const app = new H3().post("/rpc", rpc);
    const response = await post(app, [call("count", 1), call("count", 2), call("title", 3)]);
    expect(await response.json()).toEqual([success(1, 0), success(2, 42), success(3, "Issues")]);

    const wrong = () => ({ count: 0 });
    // @ts-expect-error A replacement can't change the number promised by a reusable method.
    defineJSONRPCMethod({ middleware: [wrong], handler: async () => 42 });
    // @ts-expect-error Inline middleware can't change the handler's result either.
    defineJSONRPCEndpoint({ methods: { count: { middleware: [wrong], handler: () => 42 } } });
    // @ts-expect-error A shared replacement must also work for title, not just count.
    defineJSONRPCEndpoint({ middleware: [() => 0], methods });
    // @ts-expect-error A shared replacement must respect even a single method's result.
    defineJSONRPCEndpoint({ middleware: [wrong], methods: { count } });
  });

  it("shares a replacement across handler returns and schema inputs, not wire results", async () => {
    const methods = {
      count: { handler: (): number | null => null },
      label: {
        validate: { result: z.number().transform(String) },
        handler: () => 1,
      },
    };
    const rpc = defineJSONRPCEndpoint({ middleware: [() => 0], methods });
    type Methods = InferJSONRPCMethods<typeof rpc>;
    expectTypeOf<Methods["count"]["result"]>().toEqualTypeOf<number | null>();
    expectTypeOf<Methods["label"]["result"]>().toEqualTypeOf<string>();
    const app = new H3().post("/rpc", rpc);
    const response = await post(app, [call("count", 1), call("label", 2)]);
    expect(await response.json()).toEqual([success(1, 0), success(2, "0")]);

    // @ts-expect-error Only count accepts null.
    defineJSONRPCEndpoint({ middleware: [() => null], methods });
  });

  it("reuses next, accepts replacements and validates each final success exactly once", async () => {
    const transformed: number[] = [];
    const result = z.number().transform((n) => {
      transformed.push(n);
      return String(n);
    });
    const handler = vi.fn<() => number>(() => 4);
    const rpc = defineJSONRPCEndpoint({
      methods: {
        read: {
          validate: { result },
          middleware: [
            // @ts-expect-error Exercise the runtime check when middleware returns an invalid null.
            async ({ id }, _event, next) => {
              if (id === 1) return 0;
              if (id === 2) return null;
              const first = await next();
              expect(await next()).toBe(first);
              if (id === 3) return 5;
              return undefined;
            },
          ],
          handler,
        },
        cached: { middleware: [() => false], handler: () => true },
      },
    });
    expectTypeOf<InferJSONRPCMethods<typeof rpc>["read"]["result"]>().toEqualTypeOf<string>();
    const app = new H3().post("/rpc", rpc);
    expect(
      await (
        await post(app, [...[1, 2, 3, 4].map((id) => call("read", id)), call("cached", 5)])
      ).json(),
    ).toEqual([
      success(1, "0"),
      error(2, internalError),
      success(3, "5"),
      success(4, "4"),
      success(5, false),
    ]);
    expect(handler).toHaveBeenCalledTimes(2);
    expect(transformed.toSorted((a, b) => a - b)).toEqual([0, 4, 5]);
  });

  it("keeps a rejected next() available when middleware waits before deciding", async () => {
    const cause = new Error("private");
    const failures: JSONRPCFailure[] = [];
    const rpc = defineJSONRPCEndpoint({
      middleware: [
        async ({ id }, _event, next) => {
          void next();
          await new Promise<void>((resolve) => setImmediate(resolve));
          if (id === 1) return "fallback";
        },
      ],
      methods: { read: { handler: () => Promise.reject<string>(cause) } },
      onError(failure) {
        failures.push(failure);
      },
    });
    const app = new H3().post("/rpc", rpc);
    const response = await post(app, [call("read", 1), call("read", 2)]);
    expect(await response.json()).toEqual([success(1, "fallback"), error(2, internalError)]);
    expect(failures).toMatchObject([{ id: 2, source: "handler", cause }]);
  });

  it("distinguishes returned, thrown and plain errors, including errors from middleware", async () => {
    const observed: string[] = [];
    const failure = new JSONRPCError(denied);
    const rpc = defineJSONRPCEndpoint({
      middleware: [
        async ({ id }, _event, next) => {
          if (id === 3) return failure;
          if (id === 4) throw failure;
          try {
            const result = await next();
            if (result === failure) observed.push("returned");
            return result;
          } catch (cause) {
            if (cause === failure) observed.push("thrown");
            throw cause;
          }
        },
      ],
      methods: {
        read: {
          validate: { result: z.string() },
          handler({ id }) {
            if (id === 2) throw failure;
            return failure;
          },
        },
        plain: {
          async handler({ id }) {
            return id === 5 ? denied : failure;
          },
        },
      },
    });
    expectTypeOf<InferJSONRPCMethods<typeof rpc>["plain"]["result"]>().toEqualTypeOf<
      typeof denied
    >();
    const app = new H3().post("/rpc", rpc);
    const reply = await post(app, [
      ...[1, 2, 3, 4].map((id) => call("read", id)),
      call("plain", 5),
      call("plain", 6),
    ]);
    expect(await reply.json()).toEqual([
      ...[1, 2, 3, 4].map((id) => error(id, denied)),
      success(5, denied),
      error(6, denied),
    ]);
    expect(observed.sort()).toEqual(["returned", "returned", "thrown"]);
  });

  it("keeps duplicate IDs and notifications independent on a shared event, even when reporting fails", async () => {
    const events = new Set<H3Event>();
    const failures: JSONRPCFailure[] = [];
    const calls: number[] = [];
    const rpc = defineJSONRPCEndpoint({
      methods: {
        lookup: {
          validate: {
            params: Lookup.refine(async (n) => n > 0),
            result: z.number().refine(async (n) => n !== 2),
          },
          async handler({ params }, event) {
            events.add(event);
            calls.push(params);
            return params;
          },
        },
      },
      async onError(failure, event) {
        events.add(event);
        await Promise.resolve();
        failures.push(failure);
        throw new Error("private report");
      },
    });
    const app = new H3().post("/rpc", rpc);
    const response = await post(app, [
      call("lookup", 0, { id: "0" }),
      call("lookup", 0, { id: "2" }),
      call("lookup", null, { id: "1" }),
      call("lookup", undefined, { id: "invalid" }),
      call("lookup", undefined, { id: "3" }),
    ]);
    expect(await response.json()).toEqual([
      error(0, invalidParams),
      error(0, internalError),
      success(null, 1),
    ]);
    expect(calls.toSorted((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(events.size).toBe(1);
    expect(failures).toHaveLength(3);
    expect(failures.map(({ method, id, source, kind }) => [method, id, source, kind])).toEqual(
      expect.arrayContaining([
        ["lookup", 0, "params", "issues"],
        ["lookup", 0, "result", "issues"],
        ["lookup", undefined, "params", "issues"],
      ]),
    );
  });

  it.each(["params", "handler", "middleware", "result"] as const)(
    "keeps thrown and rejected %s exceptions private",
    async (source) => {
      const cause = Object.freeze(
        new HTTPError({ status: 400, message: "private", data: { id: 1n } }),
      );
      const failures: JSONRPCFailure[] = [];
      for (const async of [false, true]) {
        const fail = (): never | Promise<never> => {
          if (async) return Promise.reject(cause);
          throw cause;
        };
        const broken: StandardSchemaV1 = {
          "~standard": { version: 1, vendor: "test", validate: fail },
        };
        const rpc = defineJSONRPCEndpoint({
          methods: {
            run: {
              validate: {
                params: source === "params" ? broken : z.undefined(),
                result: source === "result" ? broken : z.null(),
              },
              middleware: [(_call, _event, next) => (source === "middleware" ? fail() : next())],
              handler: () => (source === "handler" ? fail() : null),
            },
          },
          onError(failure) {
            failures.push(failure);
            throw new Error("failed report");
          },
        });
        const app = new H3().post("/rpc", rpc);
        expect(await (await post(app, call("run", 1))).json()).toEqual(error(1, internalError));
        const notification = await post(app, call("run"));
        expect([notification.status, await notification.text()]).toEqual([204, ""]);
      }
      expect(failures).toHaveLength(4);
      for (const failure of failures) {
        expect(failure.source).toBe(source);
        expect(failure.kind === "exception" && failure.cause).toBe(cause);
      }
    },
  );

  it("isolates arbitrary thrown values without reading their properties or prototype", async () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const failures: JSONRPCFailure[] = [];
    const rpc = defineJSONRPCEndpoint({
      methods: {
        ping,
        revoked: {
          handler() {
            throw proxy;
          },
        },
        missing: { middleware: [() => Promise.reject<never>(undefined)], handler: () => 1 },
      },
      onError(failure) {
        failures.push(failure);
      },
    });
    const app = new H3().post("/rpc", rpc);
    const response = await post(app, [call("revoked", 1), call("missing", 2), call("ping", 3)]);
    expect(await response.json()).toEqual([
      error(1, internalError),
      error(2, internalError),
      success(3, null),
    ]);
    expect(failures.find((failure) => failure.id === 1)?.source).toBe("handler");
    expect(failures.find((failure) => failure.id === 2)?.source).toBe("middleware");
  });

  it("keeps foreign schema result getters and original issues private", async () => {
    const cause = new JSONRPCError(denied);
    const issues = [{ message: "private" }];
    let reads = 0;
    const result: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: () =>
          ({
            get then() {
              reads++;
              return (resolve: (r: StandardSchemaV1.Result<unknown>) => void) =>
                resolve({
                  get value(): never {
                    throw cause;
                  },
                });
            },
          }) as never,
      },
    };
    const params: StandardSchemaV1 = {
      "~standard": { version: 1, vendor: "test", validate: () => ({ issues }) },
    };
    const failures: JSONRPCFailure[] = [];
    const rpc = defineJSONRPCEndpoint({
      methods: {
        read: { validate: { result }, handler: () => null },
        write: { validate: { params }, handler: () => null },
      },
      onError(failure) {
        failures.push(failure);
      },
    });
    const app = new H3().post("/rpc", rpc);
    expect(await (await post(app, [call("read", 1), call("write", 2)])).json()).toEqual([
      error(1, internalError),
      error(2, invalidParams),
    ]);
    expect(reads).toBe(1);
    expect(failures.find((f) => f.kind === "issues")?.issues).toBe(issues);
    expect(failures.find((f) => f.kind === "exception")?.cause).toBe(cause);
  });

  it("serializes each reply once with native envelope semantics, isolating lost or throwing values", async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const values = [
      1n,
      circular,
      Symbol(),
      () => 1,
      { toJSON: () => undefined },
      new JSONRPCError({ ...denied, data: 1n }),
    ];
    const failures: JSONRPCFailure[] = [];
    const toJSON = vi.fn<(key: string) => "result" | undefined>((key) =>
      key === "result" ? key : undefined,
    );
    const rpc = defineJSONRPCEndpoint({
      methods: {
        read: {
          validate: { params: z.tuple([z.number()]), result: z.unknown() },
          handler: ({ params: [i] }) => values[i],
        },
        date: { handler: () => ({ at: new Date(0), dropped: undefined, items: [undefined, NaN] }) },
        custom: { handler: () => ({ toJSON }) },
        ping,
      },
      onError(f) {
        failures.push(f);
      },
    });
    type Methods = InferJSONRPCMethods<typeof rpc>;
    expectTypeOf<Methods["read"]>().toEqualTypeOf<{ params: [number]; result: JSONValue }>();
    expectTypeOf<Methods["date"]["result"]["at"]>().toEqualTypeOf<string>();
    expectTypeOf<Methods["custom"]["result"]>().toEqualTypeOf<"result">();
    const app = new H3().post("/rpc", rpc);
    const response = await post(app, [
      ...values.map((_, i) => call("read", i, [i])),
      call("date", -1),
      call("custom", -2),
      call("ping", -3),
    ]);
    expect(await response.json()).toEqual([
      ...values.map((_, i) => error(i, internalError)),
      success(-1, { at: new Date(0).toJSON(), items: [null, null] }),
      success(-2, "result"),
      success(-3, null),
    ]);
    expect(toJSON).toHaveBeenCalledOnce();
    expect(failures.map((f) => f.source)).toEqual(values.map(() => "serialization"));
  });

  it("reports malformed messages, unknown and inherited methods before invocation middleware", async () => {
    const failures: JSONRPCFailure[] = [];
    const guard = vi.fn<() => void>();
    const rpc = defineJSONRPCEndpoint({
      methods: { ping, "rpc.hidden": ping },
      middleware: [guard],
      onError(f) {
        failures.push(f);
      },
    });
    const app = new H3().post("/rpc", rpc);
    const malformed = await app.request("/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect(await malformed.json()).toEqual(error(null, { code: -32700, message: "Parse error" }));
    expect(await (await post(app, [])).json()).toEqual(error(null, invalidRequest));
    expect(
      await (
        await post(app, [
          42,
          {},
          call("ping", true),
          call("ping", "", 42),
          call("constructor", 2),
          call("rpc.hidden", 3),
          call("unknown"),
        ])
      ).json(),
    ).toEqual([
      error(null, invalidRequest),
      error(null, invalidRequest),
      error(null, invalidRequest),
      error("", invalidParams),
      error(2, notFound),
      error(3, notFound),
    ]);
    expect(guard).not.toHaveBeenCalled();
    expect(failures).toHaveLength(9);
    expect(failures[0]?.source).toBe("parse");
  });

  it("checks POST, JSON media types and allowed origins outside RPC reporting", async () => {
    const report = vi.fn<() => void>();
    const def = { methods: { ping }, onError: report };
    const app = new H3()
      .all("/rpc", defineJSONRPCEndpoint(def))
      .post("/other", defineJSONRPCEndpoint(def, { allowedOrigins: ["https://game.example"] }));
    const get = await app.request("/rpc");
    expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
    const request = (type?: string, origin?: string, path = "/rpc") =>
      app.request("https://api.example" + path, {
        method: "POST",
        headers: { ...(type ? { "content-type": type } : {}), ...(origin ? { origin } : {}) },
        body: new TextEncoder().encode(JSON.stringify(call("ping", 0))),
      });
    for (const type of [undefined, "text/plain", "bad+json"])
      expect((await request(type)).status).toBe(415);
    for (const type of [
      "application/json; charset=utf-8",
      "application/json-rpc",
      "application/vnd.example+json",
    ])
      expect((await request(type)).status).toBe(200);
    expect((await request("application/json", "https://api.example")).status).toBe(200);
    expect((await request("application/json", "https://game.example")).status).toBe(403);
    expect((await request("application/json", "https://game.example", "/other")).status).toBe(200);
    expect((await request("application/json", "https://api.example", "/other")).status).toBe(403);
    expect(report).not.toHaveBeenCalled();
  });

  it("limits arrays only, with one refusal and no calls, preserving notification silence", async () => {
    const handler = vi.fn<() => number>(() => 0);
    const def = { methods: { ping: { handler } } };
    for (const maxBatchSize of [-1, 0.5, NaN])
      expect(() => defineJSONRPCEndpoint(def, { maxBatchSize })).toThrow(/maxBatchSize/);
    const app = new H3()
      .post("/rpc", defineJSONRPCEndpoint(def, { maxBatchSize: 1 }))
      .post("/off", defineJSONRPCEndpoint(def, { maxBatchSize: 0 }));
    expect(await (await post(app, [call("ping", 1)], "/off")).json()).toEqual(
      error(null, { code: -32005, message: "Batch requests are not supported" }),
    );
    expect(await (await post(app, [call("ping", 1), call("ping")])).json()).toEqual(
      error(null, tooLarge),
    );
    expect((await post(app, [call("ping"), call("ping")])).status).toBe(204);
    expect(handler).not.toHaveBeenCalled();
    expect(await (await post(app, call("ping", 0), "/off")).json()).toEqual(success(0, 0));
    expect(await (await post(app, [call("ping", 1)])).json()).toEqual([success(1, 0)]);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("dispatches batches concurrently without a default item cap and leaves h3 unchanged", async () => {
    let peak = 0;
    let active = 0;
    const handler = async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
    };
    const app = new H3()
      .post("/rpc", defineJSONRPCEndpoint({ methods: { ping: { handler } } }))
      .post("/native", defineJsonRpcHandler({ methods: { ping: handler } }));
    const batch = Array.from({ length: 101 }, () => call("ping"));
    expect((await post(app, batch)).status).toBe(204);
    expect(peak).toBe(101);
    expect(await (await post(app, batch, "/native")).json()).toMatchObject({
      error: { code: -32600 },
    });
    expect((await post(app, call("ping"), "/native")).status).toBe(202);
  });

  it("guards upgrades, responds over a real socket and keeps it open after a batch refusal", async () => {
    const peers = new Set<WebSocketPeer>();
    const upgrades = vi.fn<() => void>();
    const rpc = defineJSONRPCEndpoint(
      {
        methods: {
          ping,
          move: {
            validate: {
              params: z.tuple([z.number(), z.number()]).transform(([x, y]) => ({ x, y })),
              result: z
                .object({ x: z.number(), y: z.number() })
                .transform(({ x, y }) => [x, y] as const),
            },
            handler({ params }, peer) {
              expectTypeOf(peer).toEqualTypeOf<WebSocketPeer>();
              expectTypeOf(params).toEqualTypeOf<{ x: number; y: number }>();
              peers.add(peer);
              return params;
            },
          },
        },
        onError(_failure, peer) {
          expectTypeOf(peer).toEqualTypeOf<WebSocketPeer>();
          peers.add(peer);
        },
      },
      { transport: "websocket", hooks: { upgrade: upgrades }, maxBatchSize: 3 },
    );
    type Move = InferJSONRPCMethods<typeof rpc>["move"];
    expectTypeOf<Move>().toEqualTypeOf<{
      params: [number, number];
      result: readonly [number, number];
    }>();
    const app = new H3().get("/ws", rpc);
    const adapter = nodeAdapter({
      async resolve(request) {
        const response = await app.fetch(request);
        const hooks = getWebSocketHooks(request);
        return hooks ?? { upgrade: () => response };
      },
    });
    const server = createServer();
    server.on("upgrade", (request, socket, head) => adapter.handleUpgrade(request, socket, head));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing port");
      const origin = `http://127.0.0.1:${address.port}`;
      const denied = await app.request(`${origin}/ws`, {
        headers: { origin: "https://other.example", upgrade: "websocket" },
      });
      expect(denied.status).toBe(403);
      expect(upgrades).not.toHaveBeenCalled();
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
      await once(socket, "open");
      expect(upgrades).toHaveBeenCalledOnce();
      async function exchange(body: string) {
        const message = once(socket, "message", { signal: AbortSignal.timeout(3000) });
        socket.send(body);
        const [reply] = await message;
        return JSON.parse(reply.data);
      }
      expect(await exchange("{")).toEqual(error(null, { code: -32700, message: "Parse error" }));
      expect(await exchange(JSON.stringify(Array(4).fill(call("ping", 1))))).toEqual(
        error(null, { ...tooLarge, data: { limit: 3 } }),
      );
      const params: Move["params"] = [12, 34];
      socket.send(JSON.stringify(call("ping")));
      expect(
        await exchange(
          JSON.stringify([
            call("move", 1, params),
            call("move", 2, [1]),
            call("move", undefined, params),
          ]),
        ),
      ).toEqual([success(1, [12, 34]), error(2, invalidParams)]);
      expect(peers.size).toBe(1);
      socket.close();
    } finally {
      adapter.closeAll(1000, "done", true);
      await adapter.close();
      server.close();
    }
  });
});

describe("JSONRPCError", () => {
  it("reserves protocol codes for the dispatcher", () => {
    for (const code of [-32768, -32000, 0.1, NaN])
      expect(() => new JSONRPCError({ code, message: "bad" })).toThrow(TypeError);
    expect(new JSONRPCError(denied)).toMatchObject(denied);
  });
});

function call(method: string, id?: unknown, params?: unknown) {
  return { jsonrpc: "2.0", method, id, params };
}
function success(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}
function error(id: unknown, error: unknown) {
  return { jsonrpc: "2.0", id, error };
}
function post(app: H3, body: unknown, path = "/rpc") {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
