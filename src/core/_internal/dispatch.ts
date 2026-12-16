import { assertMethod, defineHandler } from "h3";
import type { Middleware } from "h3";

import { ENDPOINT_KEY } from "../definition.ts";
import type { AnyEndpoint, EndpointDefinition, OperationDefinition } from "../endpoint.ts";
import { createOperationHandler } from "./operation.ts";
import { resolveOperationKey, shouldAllowHead } from "./route-meta.ts";

/** Selects the operation before running any endpoint or record middleware. */
export function createEndpointHandler(
  definition: EndpointDefinition,
  { middleware = [] }: { middleware?: readonly Middleware[] } = {},
): AnyEndpoint {
  const { method, operations } = definition;
  const compile = (operation: OperationDefinition) =>
    createOperationHandler(operation, { middleware: [...middleware, ...operation.middleware] });
  const methods = method && [...method];
  const allowHead = shouldAllowHead(methods);
  const handlers =
    definition.form === "single"
      ? { "*": compile(Object.values(operations)[0]!) }
      : Object.fromEntries(
          Object.entries(operations).map(([key, operation]) => [key, compile(operation)]),
        );
  const handler = defineHandler((event) => {
    if (methods) assertMethod(event, methods, allowHead);
    const key =
      definition.form === "single" ? "*" : resolveOperationKey(operations, event.req.method)!;
    return handlers[key]!(event);
  });
  // SAFETY: the frozen definition supplies the endpoint marker on the h3 handler.
  return Object.defineProperty(handler, ENDPOINT_KEY, {
    value: definition,
    enumerable: true,
  }) as unknown as AnyEndpoint;
}
