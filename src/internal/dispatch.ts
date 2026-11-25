import { assertMethod, defineHandler } from "h3";
import type { EventHandlerWithFetch, Middleware } from "h3";

import type { EndpointDefinition } from "../endpoint.ts";
import { operationHandler } from "./operation.ts";

/**
 * Builds the h3 handler of an endpoint from its definition. A single-form endpoint runs its
 * operation. A multi-form endpoint runs the top-level `middleware`, then dispatches on the request
 * method to the declared operation (`405` otherwise, HEAD served by GET), which runs its own
 * middleware layers and validation.
 *
 * @example
 * const handler = endpointHandler(buildEndpointDefinition(def), { middleware: def.middleware });
 */
export function endpointHandler(
  definition: EndpointDefinition,
  { middleware = [] }: { middleware?: readonly Middleware[] },
): EventHandlerWithFetch {
  if (definition.form === "single") {
    const operation = Object.values(definition.operations)[0]!;
    return operationHandler(operation, {
      method: definition.method,
      middleware: operation.middleware,
    });
  }
  const methods = definition.method!;
  const operations = Object.fromEntries(
    methods.map((method) => {
      const operation = definition.operations[method]!;
      // The top-level layer opens `operation.middleware` and runs before dispatch.
      const own = operation.middleware.slice(middleware.length);
      return [method, operationHandler(operation, { method: undefined, middleware: own })];
    }),
  );
  const allowHead = methods.includes("GET") && !methods.includes("HEAD");
  return defineHandler({
    middleware: [...middleware],
    handler: (event) => {
      assertMethod(event, [...methods], allowHead);
      const method = event.req.method.toUpperCase();
      return operations[method === "HEAD" && allowHead ? "GET" : method]!(event);
    },
  });
}
