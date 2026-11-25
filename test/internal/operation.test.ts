import type { H3Event } from "h3";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { OperationDefinition } from "../../src/index.ts";
import { operationHandler } from "../../src/internal/operation.ts";

const Body = z.object({ n: z.number() });

function operation(parts: Partial<OperationDefinition>): OperationDefinition {
  return { openapi: [], middleware: [], handler: () => null, ...parts };
}

describe("operationHandler", () => {
  it("answers 415 when no declared media type matches the request, never skipping validation", async () => {
    const handler = vi.fn<(event: H3Event) => Promise<unknown>>(async (event) => event.req.json());
    const op = operation({ body: { "application/json;charset=utf-8": Body }, handler });
    const res = await operationHandler(op, { method: ["POST"], middleware: [] }).fetch(
      new Request("http://localhost/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"n":"x"}',
      }),
    );
    expect(res.status).toBe(415);
    expect(handler).not.toHaveBeenCalled();
  });
});
