import type { StandardSchemaV1 } from "@standard-schema/spec";

import { chain } from "./promise.ts";
import type { MaybePromise } from "./types.ts";

/** Only reported issues need an endpoint error. Let exceptions reach h3 unchanged. */
export function runValidation(
  schema: StandardSchemaV1,
  value: unknown,
  onFailure: (result: StandardSchemaV1.FailureResult) => never,
): MaybePromise<unknown> {
  return chain(schema["~standard"].validate(value), (result) =>
    result.issues ? onFailure(result) : result.value,
  );
}
