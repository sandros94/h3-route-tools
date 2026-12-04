import { assertMethod, defineHandler } from "h3";
import type { EventHandlerWithFetch, H3Event, Middleware } from "h3";

import type { EndpointDefinition } from "../endpoint.ts";
import { createOperationHandler } from "./operation.ts";
import { bindOperation, resolveOperationKey, shouldAllowHead } from "./route-meta.ts";

/**
 * Builds the h3 handler of an endpoint from its definition. A single-form endpoint runs its operation. A multi-form endpoint binds the event to the request method's operation and runs the top-level `middleware`, then dispatches on the request method to the declared operation (`405` otherwise, HEAD served by GET), which runs its own middleware layers and validation.
 *
 * @example
 * const handler = createEndpointHandler(parseEndpointDefinition(def), { middleware: def.middleware });
 */
export function createEndpointHandler(
  definition: EndpointDefinition,
  { middleware = [] }: { middleware?: readonly Middleware[] },
): EventHandlerWithFetch {
  if (definition.form === "single") {
    const operation = Object.values(definition.operations)[0]!;

    return createOperationHandler(operation, {
      method: definition.method,
      middleware: operation.middleware,
    });
  }

  const methods = definition.method!;
  const operationHandlers = Object.fromEntries(
    methods.map((method) => {
      const operation = definition.operations[method]!;
      // The top-level layer opens `operation.middleware` and runs before dispatch.
      const ownMiddleware = operation.middleware.slice(middleware.length);

      return [
        method,
        createOperationHandler(operation, { method: undefined, middleware: ownMiddleware }),
      ];
    }),
  );
  const allowHead = shouldAllowHead(methods);
  const resolveKey = (event: H3Event) =>
    resolveOperationKey(definition.operations, event.req.method);

  return defineHandler({
    middleware: [
      (event) => {
        const key = resolveKey(event);
        const operation = key === undefined ? undefined : definition.operations[key];
        bindOperation(event, operation);
      },
      ...middleware,
    ],
    handler: (event) => {
      assertMethod(event, [...methods], allowHead);

      return operationHandlers[resolveKey(event)!]!(event);
    },
  });
}
