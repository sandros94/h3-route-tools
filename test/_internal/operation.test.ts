import { H3Event } from "h3";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createOperationHandler } from "../../src/_internal/operation.ts";
import type { OperationDefinition } from "../../src/index.ts";

const Body = z.object({ n: z.number() });

function operation(parts: Partial<OperationDefinition>): OperationDefinition {
  return { openapi: [], middleware: [], handler: () => null, ...parts };
}

describe("createOperationHandler", () => {
  it("never skips validation for a media type h3 accepts", async () => {
    const handler = vi.fn<(event: H3Event) => Promise<unknown>>(async (event) => event.req.json());
    const op = operation({ body: { "application/json;charset=utf-8": Body }, handler });
    const res = await createOperationHandler(op, { method: ["POST"], middleware: [] }).fetch(
      new Request("http://localhost/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"n":"x"}',
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ message: "Validation failed" });
  });
});

describe("createOperationHandler timing", () => {
  const Query = z.object({ q: z.string() });
  const Ok = z.object({ ok: z.boolean() });
  const call = (op: OperationDefinition, url = "http://localhost/?q=a") =>
    createOperationHandler(op, { method: ["GET"], middleware: [] })(new H3Event(new Request(url)));

  it("answers synchronously when every schema and the handler are synchronous", () => {
    const result = call(
      operation({ query: Query, response: { 200: Ok }, handler: () => ({ ok: true }) }),
    );
    expect(result).not.toBeInstanceOf(Promise);
    expect(result).toEqual({ ok: true });
  });

  it("throws a synchronous validation failure, which h3 answers with a 400", async () => {
    const op = operation({ query: Query, handler: () => ({ ok: true }) });
    expect(() => call(op, "http://localhost/")).toThrow("Validation failed");
    const res = await createOperationHandler(op, { method: ["GET"], middleware: [] }).fetch(
      "http://localhost/",
    );
    expect(res.status).toBe(400);
  });

  it("waits for an async schema, then runs the handler", async () => {
    const handler = vi.fn(() => ({ ok: true }));
    const Slow = Query.refine(async () => true);
    const result = call(operation({ query: Slow, response: { 200: Ok }, handler }));
    expect(result).toBeInstanceOf(Promise);
    expect(handler).not.toHaveBeenCalled();
    await expect(result).resolves.toEqual({ ok: true });
  });

  it("validates the value a thenable handler return resolves to", async () => {
    const thenable = { then: (resolve: (value: unknown) => void) => resolve({ ok: "yes" }) };
    const op = operation({ response: { 200: Ok }, handler: () => thenable as never });
    const res = await createOperationHandler(op, { method: ["GET"], middleware: [] }).fetch(
      "http://localhost/",
    );
    expect(res.status).toBe(500);
  });
});
