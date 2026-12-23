import { H3, useSession } from "h3";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import type { InferJSONRPCMethods } from "../../../src/core/json-rpc.ts";
import { defineErrors, defineProtocol } from "../../../src/core/json-rpc/internal.ts";
import type { ProtocolFailure } from "../../../src/core/json-rpc/internal.ts";

const errors = {
  mismatch: { code: -32020, message: "Mismatch", status: 400 },
  missing: { code: -32602, message: "Missing metadata", status: 400 },
  target: { code: -32602, message: "Unknown target" },
  version: {
    code: -32022,
    message: "Unsupported",
    status: 400,
    data: (requested: string) => ({ requested }),
  },
  broken: { code: -32030, message: "Broken", status: 409, data: () => 1n },
};
const Fault = defineErrors(errors);
const shared = Object.freeze(new Fault("mismatch"));
const rpc = defineProtocol({
  errors: Fault,
  status: { methodNotFound: 404 },
  validID: (id) => typeof id === "string" || Number.isInteger(id),
  async inspect({ params }, event) {
    const token = event.req.headers.get("token");
    if (token === "missing") return new Fault("missing");
    if (token === "bad") throw new Fault("version", token);
    if (token === "throw") throw new Error("private");
    return { protocol: { token, raw: params } };
  },
});
function request(body: unknown, token = "ok", signal?: AbortSignal) {
  return new Request("https://example.test/rpc", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", token },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const message = { jsonrpc: "2.0", id: 0, method: "lookup", params: { id: "007" } };

describe("defineErrors", () => {
  it("derives constructor arguments, checks registrations and recognizes only its own errors", () => {
    const Other = defineErrors(errors);
    expect(Fault.isProtocolError(shared)).toBe(true);
    expect(Other.isProtocolError(shared)).toBe(false);
    expect(new Fault("version", "v1").data).toEqual({ requested: "v1" });
    expect(() => defineErrors({ wrong: { code: 1.5, message: "Bad" } })).toThrow(TypeError);
    expect(() => defineErrors({ wrong: { code: -1, message: "Bad", status: 204 } })).toThrow(
      TypeError,
    );
    // @ts-expect-error Inherited names are not registered errors.
    expect(() => new Fault("constructor")).toThrow(TypeError);
    // @ts-expect-error The error requires the requested version.
    const invalid = () => new Fault("version");
    expect(invalid).toBeTypeOf("function");
  });
});

describe("defineProtocol", () => {
  it("inspects once before lookup and carries checked fields separately from transformed params", async () => {
    const transform = vi.fn<(value: { id: string }) => number>(({ id }) => Number(id));
    const result = vi.fn<(value: string) => number>(Number);
    const lookup = rpc.method({
      validate: {
        params: z.object({ id: z.string() }).transform(transform),
        result: z.string().transform(result),
      },
      middleware: [
        ({ protocol, params }, event) => {
          expect(protocol.raw).toEqual(message.params);
          expect(event.req.bodyUsed).toBe(true);
          expect(params).toBe(7);
        },
      ],
      handler({ protocol, params }, event) {
        expectTypeOf(protocol.token).toEqualTypeOf<string | null>();
        expectTypeOf(params).toEqualTypeOf<number>();
        expect(event.url.pathname).toBe("/rpc");
        if (protocol.token === "target") return new Fault("target");
        return String(params);
      },
    });
    const endpoint = rpc.endpoint({
      methods: { lookup, other: { handler: () => false } },
      middleware: [
        (call) => {
          if (call.method === "lookup") expectTypeOf(call.params).toEqualTypeOf<number>();
        },
      ],
    });
    type Methods = InferJSONRPCMethods<typeof endpoint>;
    expectTypeOf<Methods["lookup"]>().toEqualTypeOf<{ params: { id: string }; result: number }>();
    // @ts-expect-error result schema takes a string
    rpc.method({ validate: { result: z.string() }, handler: () => true });
    for (const [method, token, status, error] of [
      ["unknown", "bad", 400, { code: -32022, message: "Unsupported", data: { requested: "bad" } }],
      ["unknown", "ok", 404, { code: -32601, message: "Method not found" }],
      ["lookup", "missing", 400, { code: -32602, message: "Missing metadata" }],
      ["lookup", "throw", 200, { code: -32603, message: "Internal error" }],
      ["lookup", "target", 200, { code: -32602, message: "Unknown target" }],
    ] as const) {
      const response = await endpoint.fetch(request({ ...message, method }, token));
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 0, error });
    }
    expect(await (await endpoint.fetch(request(message))).json()).toEqual({
      jsonrpc: "2.0",
      id: 0,
      result: 7,
    });
    expect(transform).toHaveBeenCalledTimes(2);
    expect(result).toHaveBeenCalledOnce();
  });

  it("requires successful inspection before dispatch, even with another catalog's error", async () => {
    const Other = defineErrors(errors);
    const foreign = new Other("mismatch");
    const handler = vi.fn<() => string>(() => "ok");
    const onError = vi.fn<(failure: ProtocolFailure) => void>();
    const protocol = defineProtocol({
      errors: Fault,
      validID: () => true,
      inspect: (_, event) =>
        event.req.headers.get("token") === "ok" ? { protocol: undefined } : foreign,
    });
    const endpoint = protocol.endpoint({ methods: { lookup: { handler } }, onError });
    expect(await (await endpoint.fetch(request(message, "other"))).json()).toEqual({
      jsonrpc: "2.0",
      id: 0,
      error: { code: -32603, message: "Internal error" },
    });
    expect(onError.mock.calls[0]?.[0]).toMatchObject({
      source: "inspect",
      kind: "exception",
      cause: foreign,
    });
    expect(await (await endpoint.fetch(request(message))).json()).toMatchObject({ result: "ok" });
    expect(handler).toHaveBeenCalledOnce();
  });

  it("validates status overrides at registration and keeps the checked values", async () => {
    const status = { methodNotFound: 204 };
    const options = {
      errors: Fault,
      status,
      validID: () => true,
      inspect: () => ({ protocol: {} }),
    };
    expect(() => defineProtocol(options)).toThrow(/methodNotFound/);
    status.methodNotFound = 404;
    const protocol = defineProtocol(options);
    status.methodNotFound = 204;
    const endpoint = protocol.endpoint({ methods: {} });
    const response = await endpoint.fetch(request(message));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: -32601 } });
  });

  it("rejects invalid envelopes, arrays and notifications without invoking methods", async () => {
    const lookup = vi.fn<() => void>();
    const endpoint = rpc.endpoint({ methods: { lookup: { handler: lookup } } });
    for (const body of [[], [message], { ...message, id: null }, { ...message, id: 0.1 }, "{"]) {
      const r = await endpoint.fetch(request(body));
      expect(await r.json()).toEqual({
        jsonrpc: "2.0",
        error: {
          code: body === "{" ? -32700 : -32600,
          message: body === "{" ? "Parse error" : "Invalid Request",
        },
      });
    }
    const bad = await endpoint.fetch(request({ ...message, jsonrpc: "1.0" }));
    expect(await bad.json()).toMatchObject({ id: 0, error: { code: -32600 } });
    const notification = await endpoint.fetch(request({ ...message, id: undefined }));
    expect(notification.status).toBe(400);
    expect(await notification.text()).toBe("");
    expect(lookup).not.toHaveBeenCalled();
    const app = new H3().all("/rpc", endpoint);
    expect(
      (await app.request("/rpc", { headers: { origin: "https://other.example" } })).status,
    ).toBe(403);
    expect((await app.request("/rpc")).status).toBe(405);
    expect((await app.request("/rpc", { method: "POST" })).status).toBe(415);
  });

  it("isolates failures, metadata and diagnostics even with equal IDs and a reused error", async () => {
    const reports: string[] = [];
    const endpoint = rpc.endpoint({
      methods: {
        lookup: {
          async handler({ protocol }) {
            await Promise.resolve();
            if (protocol.token === "return") return shared;
            if (protocol.token === "throwFault") throw shared;
            if (protocol.token === "broken") return new Fault("broken");
            return protocol.token;
          },
        },
      },
      middleware: [({ protocol }) => (protocol.token === "stop" ? shared : undefined)],
      onError(failure) {
        reports.push(failure.source);
        throw new Error("private");
      },
    });
    type Methods = InferJSONRPCMethods<typeof endpoint>;
    expectTypeOf<Methods["lookup"]["result"]>().toEqualTypeOf<string | null>();
    const replies = await Promise.all(
      ["return", "throwFault", "stop", "broken", "a", "b"].map(async (token) => {
        const res = await endpoint.fetch(request(message, token));
        return { status: res.status, body: await res.json() };
      }),
    );
    const mismatch = { status: 400, body: { error: { code: -32020, message: "Mismatch" } } };
    expect(replies).toMatchObject([
      mismatch,
      mismatch,
      mismatch,
      { status: 200, body: { error: { code: -32603, message: "Internal error" } } },
      { status: 200, body: { result: "a" } },
      { status: 200, body: { result: "b" } },
    ]);
    expect(reports.sort()).toEqual(["handler", "handler", "middleware", "serialization"]);
  });

  it("opens a stream only on demand and ends with the original ID without cancelling completed work", async () => {
    const signals: AbortSignal[] = [];
    const endpoint = rpc.endpoint({
      methods: {
        lookup: {
          async handler({ protocol, channel, signal }) {
            signals.push(signal);
            if (protocol.token === "quiet") return 0;
            if (protocol.token === "explicit") channel.start();
            else await channel.notify("changed", { n: 1 });
            return 2;
          },
        },
      },
    });
    const plain = await endpoint.fetch(request(message, "quiet"));
    expect(await plain.json()).toMatchObject({ result: 0 });
    for (const token of ["explicit", "notify"]) {
      const res = await endpoint.fetch(request(message, token));
      expect(res.headers.get("content-type")).toBe("text/event-stream");
      const frames = (await res.text())
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => JSON.parse(line.slice(6)) as unknown);
      expect(frames).toEqual([
        ...(token === "explicit" ? [] : [{ jsonrpc: "2.0", method: "changed", params: { n: 1 } }]),
        { jsonrpc: "2.0", id: 0, result: 2 },
      ]);
    }
    expect(signals.every((signal) => !signal.aborted)).toBe(true);
  });

  it("cancels work on request abort or premature reader close", async () => {
    for (const abort of [true, false]) {
      const controller = new AbortController();
      const cancelled = Promise.withResolvers<void>();
      const check = vi.fn<(value: number) => number>(Number);
      const endpoint = rpc.endpoint({
        methods: {
          lookup: {
            validate: { result: z.number().transform(check) },
            async handler({ channel, signal }) {
              signal.addEventListener("abort", () => cancelled.resolve(), { once: true });
              await channel.notify("started", {});
              await cancelled.promise;
              return 2;
            },
          },
        },
      });
      const res = await endpoint.fetch(request(message, "ok", controller.signal));
      const reader = res.body!.getReader();
      await reader.read();
      if (abort) controller.abort();
      else await reader.cancel();
      await cancelled.promise;
      expect((await reader.read()).done).toBe(true);
      expect(check).not.toHaveBeenCalled();
    }
  });

  it("does not start the next layer after a stream closes during middleware", async () => {
    const handler = vi.fn<() => number>(() => 1);
    const layer = vi.fn<() => void>();
    for (const explicit of [true, false]) {
      const resumed = Promise.withResolvers<void>();
      const endpoint = rpc.endpoint({
        middleware: [
          async ({ channel, signal }, _event, next) => {
            channel.start();
            await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
            resumed.resolve();
            if (explicit) return next();
          },
        ],
        methods: { lookup: { middleware: [layer], handler } },
      });
      const response = await endpoint.fetch(request(message));
      await response.body!.cancel();
      await resumed.promise;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    expect(layer).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("lets application code manage a session on the current h3 event", async () => {
    const endpoint = rpc.endpoint({
      methods: {
        lookup: {
          async handler(_call, event) {
            const session = await useSession<{ count: number }>(event, {
              password: "x".repeat(32),
            });
            const count = (session.data.count ?? 0) + 1;
            await session.update({ count });
            return count;
          },
        },
      },
    });
    const first = await endpoint.fetch(request(message));
    const next = request(message);
    next.headers.set("cookie", first.headers.get("set-cookie")!.split(";")[0]!);
    expect(await first.json()).toMatchObject({ result: 1 });
    expect(await (await endpoint.fetch(next)).json()).toMatchObject({ result: 2 });
    expect(await (await endpoint.fetch(request(message))).json()).toMatchObject({ result: 1 });
  });
});
