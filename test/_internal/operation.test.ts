import { H3Event } from "h3";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createOperationHandler } from "../../src/_internal/operation.ts";
import type { OperationDefinition } from "../../src/endpoint.ts";

describe("createOperationHandler", () => {
  describe("body gate", () => {
    it("never skips validation for a media type h3 accepts", async () => {
      const Body = z.object({ n: z.number() });
      const handler = vi.fn<(event: H3Event) => Promise<unknown>>(async (event) =>
        event.req.json(),
      );
      const operation = createOperation({
        body: { "application/json;charset=utf-8": Body },
        handler,
      });
      const handlePost = createOperationHandler(operation, { method: ["POST"], middleware: [] });

      const response = await handlePost.fetch(
        new Request("http://localhost/", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"n":"x"}',
        }),
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ message: "Validation failed" });
    });

    it("refuses a body announced without Content-Type with a 415", async () => {
      const operation = createOperation({
        body: { "application/json": z.object({ n: z.number() }).optional() },
        handler: () => "ok",
      });
      const handlePost = createOperationHandler(operation, { method: ["POST"], middleware: [] });
      const send = (headers: Record<string, string>) =>
        handlePost.fetch(new Request("http://localhost/", { method: "POST", headers }));
      const announcing: Record<string, string>[] = [
        { "transfer-encoding": "chunked" },
        { "content-length": "3" },
      ];

      for (const headers of announcing) {
        const response = await send(headers);

        expect(response.status).toBe(415);
        expect(await response.json()).toMatchObject({
          message: "Missing Content-Type. Expected one of: application/json",
        });
      }

      expect((await send({ "content-length": "0" })).status).toBe(200);
      expect((await send({})).status).toBe(200);
    });
  });

  describe("timing", () => {
    const Query = z.object({ q: z.string() });
    const Ok = z.object({ ok: z.boolean() });

    it("answers synchronously when every schema and the handler are synchronous", () => {
      const operation = createOperation({
        query: Query,
        response: { 200: Ok },
        handler: () => ({ ok: true }),
      });

      const answer = callGetHandler(operation, "http://localhost/?q=a");

      expect(answer).not.toBeInstanceOf(Promise);
      expect(answer).toEqual({ ok: true });
    });

    it("throws a synchronous validation failure, which h3 answers with a 400", async () => {
      const operation = createOperation({ query: Query, handler: () => ({ ok: true }) });

      expect(() => callGetHandler(operation, "http://localhost/")).toThrow("Validation failed");

      const response = await createGetHandler(operation).fetch("http://localhost/");

      expect(response.status).toBe(400);
    });

    it("waits for an async schema, then runs the handler", async () => {
      const handler = vi.fn<() => { ok: boolean }>(() => ({ ok: true }));
      const Slow = Query.refine(async () => true);
      const operation = createOperation({ query: Slow, response: { 200: Ok }, handler });

      const answer = callGetHandler(operation, "http://localhost/?q=a");

      expect(answer).toBeInstanceOf(Promise);
      expect(handler).not.toHaveBeenCalled();
      await expect(answer).resolves.toEqual({ ok: true });
    });

    it("validates the value a thenable handler return resolves to", async () => {
      const thenable = { then: (resolve: (value: unknown) => void) => resolve({ ok: "yes" }) };
      const operation = createOperation({
        response: { 200: Ok },
        handler: () => thenable as never,
      });

      const response = await createGetHandler(operation).fetch("http://localhost/");

      expect(response.status).toBe(500);
    });
  });
});

function createOperation(parts: Partial<OperationDefinition>): OperationDefinition {
  return { openapi: [], middleware: [], handler: () => null, ...parts };
}

function createGetHandler(operation: OperationDefinition) {
  return createOperationHandler(operation, { method: ["GET"], middleware: [] });
}

function callGetHandler(operation: OperationDefinition, url: string) {
  return createGetHandler(operation)(new H3Event(new Request(url)));
}
