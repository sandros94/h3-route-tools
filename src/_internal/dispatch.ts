import { assertMethod, defineHandler } from "h3";
import type { EventHandlerWithFetch, H3Event, Middleware } from "h3";

import type { EndpointDefinition } from "../endpoint.ts";
import { operationHandler } from "./operation.ts";
import { bindDecodeParams, operationKey } from "./route-meta.ts";

/**
 * Builds the h3 handler of an endpoint from its definition. A single-form endpoint runs its
 * operation. A multi-form endpoint binds the event to the `decodeParams` of the request method's
 * operation and runs the top-level `middleware`, then dispatches on the request method to the
 * declared operation (`405` otherwise, HEAD served by GET), which runs its own middleware layers
 * and validation.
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
  const target = (event: H3Event) => operationKey(definition.operations, event.req.method);
  return defineHandler({
    middleware: [
      (event) => {
        const key = target(event);
        const operation = key === undefined ? undefined : definition.operations[key];
        bindDecodeParams(event, { decodeParams: operation?.decodeParams });
      },
      ...middleware,
    ],
    handler: (event) => {
      assertMethod(event, [...methods], allowHead);
      return operations[target(event)!]!(event);
    },
  });
}
