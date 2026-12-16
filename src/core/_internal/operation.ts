import type { StandardSchemaV1 } from "@standard-schema/spec";
import { defineHandler, getQuery, getRouterParams } from "h3";
import type { EventHandlerWithFetch, H3Event, Middleware } from "h3";

import type { OperationDefinition, ValidatedInput } from "../endpoint.ts";
import { runHandler } from "./execution.ts";
import { createRecord } from "./object.ts";
import { chain } from "./promise.ts";
import { createBodyReader } from "./request.ts";
import { validateResponse } from "./response.ts";
import { withValidated } from "./route-meta.ts";
import type { MaybePromise } from "./types.ts";
import { validate } from "./validation.ts";

/** Checks transport and validates request parts before middleware. Only the handler's return goes through response validation. */
export function createOperationHandler(
  operation: OperationDefinition,
  { middleware }: { middleware: readonly Middleware[] },
): EventHandlerWithFetch {
  const { params, query, headers, onError, decodeParams } = operation;
  const declared = [
    ...Object.keys(operation.body ?? {}),
    ...Object.keys(operation.raw?.body ?? {}),
  ];
  const checks: [
    keyof Omit<ValidatedInput, "body">,
    StandardSchemaV1,
    (event: H3Event) => unknown,
  ][] = [];
  if (params)
    checks.push([
      "params",
      params,
      (event) =>
        createRecord(Object.entries(getRouterParams(event, { decode: decodeParams ?? false }))),
    ]);
  if (query) checks.push(["query", query, getQuery]);
  if (headers) checks.push(["headers", headers, (event) => createRecord(event.req.headers)]);

  const handle = defineHandler({
    middleware: middleware.map(
      (layer): Middleware =>
        (event, next) =>
          runHandler(() => layer(event, next)),
    ),
    handler: (event) =>
      runHandler(() =>
        chain(operation.handler(event), (value) => validateResponse(value, { event, operation })),
      ),
  });
  return defineHandler((event) => {
    const validated: ValidatedInput = {};
    if (declared.length) {
      const body = createBodyReader(event, { operation, declared });
      if (body) validated.body = body;
    }
    const validateFrom = (index: number): MaybePromise<unknown> => {
      const check = checks[index];
      if (!check) return handle(withValidated(event, { validated, decodeParams }));
      const [source, schema, read] = check;
      return chain(validate(schema, { event, data: read(event), source, onError }), (output) => {
        validated[source] = output;
        return validateFrom(index + 1);
      });
    };
    return validateFrom(0);
  });
}
