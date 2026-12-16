import type { StandardSchemaV1 } from "@standard-schema/spec";

import { chain } from "./promise.ts";
import type { MaybePromise, OutputOf } from "./types.ts";

/** A checked value, issues reported by the schema, or an exception thrown or rejected by it. */
export type SchemaCheck<T> =
  | { readonly kind: "success"; readonly value: T }
  | { readonly kind: "issues"; readonly issues: readonly StandardSchemaV1.Issue[] }
  | { readonly kind: "exception"; readonly cause: unknown };

/**
 * Runs one Standard Schema without choosing an error response or serializing its output.
 * Synchronous validators return immediately. Issues and exceptions can contain private values.
 *
 * @example
 * const checked = await checkSchema(Arguments, input);
 * if (checked.kind === "success") return lookup(checked.value);
 */
export function checkSchema<TSchema extends StandardSchemaV1>(
  schema: TSchema,
  value: unknown,
): MaybePromise<SchemaCheck<OutputOf<TSchema>>>;
export function checkSchema(
  schema: StandardSchemaV1,
  value: unknown,
): MaybePromise<SchemaCheck<unknown>> {
  try {
    // Reading the result belongs to validation too. A schema can expose its value through a getter.
    const checked = chain(schema["~standard"].validate(value), (result): SchemaCheck<unknown> => {
      const { issues } = result;
      return issues ? { kind: "issues", issues } : { kind: "success", value: result.value };
    });

    return checked instanceof Promise ? checked.catch(exception) : checked;
  } catch (cause) {
    return exception(cause);
  }
}

function exception(cause: unknown): SchemaCheck<never> {
  return { kind: "exception", cause };
}
