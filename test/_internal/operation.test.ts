import { H3Event } from "h3";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createOperationHandler } from "../../src/_internal/operation.ts";
import type { OperationDefinition } from "../../src/endpoint.ts";

describe("createOperationHandler", () => {
  const Query = z.object({ q: z.string() });
  const Ok = z.object({ ok: z.boolean() });

  it("answers or throws synchronously when every schema and the handler are synchronous", () => {
    const operation = createOperation({
      query: Query,
      response: { 200: Ok },
      handler: () => ({ ok: true }),
    });

    const answer = callGetHandler(operation, "http://localhost/?q=a");

    expect(answer).not.toBeInstanceOf(Promise);
    expect(answer).toEqual({ ok: true });
    expect(() => callGetHandler(operation, "http://localhost/")).toThrow("Validation failed");
  });
});

function createOperation(parts: Partial<OperationDefinition>): OperationDefinition {
  return { openapi: [], middleware: [], handler: () => null, ...parts };
}

function callGetHandler(operation: OperationDefinition, url: string) {
  const handleGet = createOperationHandler(operation, { method: ["GET"], middleware: [] });
  return handleGet(new H3Event(new Request(url)));
}
