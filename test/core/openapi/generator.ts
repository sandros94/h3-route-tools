/*
 * Generates documents for the tests in `test/core/openapi/`, each one checked as valid
 * OpenAPI 3.2 by `oas-validator.ts`. Call `createGenerator` with the defaults of a suite, then the
 * function it returns with the route entries of a test.
 */
import { expect } from "vitest";

import { generateOpenAPIDocument } from "../../../src/core/openapi/index.ts";
import type {
  OpenAPIGeneratorOptions,
  OpenAPIRouteEntry,
} from "../../../src/core/openapi/index.ts";
import { findOpenAPIErrors } from "./oas-validator.ts";

export const info = { title: "Tracker", version: "1.0.0" };

/**
 * Creates a generator on a base document holding `info`, asserting that every document it
 * generates is valid OpenAPI 3.2. The config of each call overrides `defaults` key by key.
 *
 * @example
 * const generate = createGenerator({ diagnostics: { "missing-response": "off" } });
 * const { document } = await generate([{ route: "/issues", handler: listIssues }]);
 */
export function createGenerator(defaults: Partial<OpenAPIGeneratorOptions> = {}) {
  return async (entries: OpenAPIRouteEntry[], config: Partial<OpenAPIGeneratorOptions> = {}) => {
    const generated = await generateOpenAPIDocument(entries, {
      document: { info },
      ...defaults,
      ...config,
    });

    expect(findOpenAPIErrors(generated.document)).toEqual([]);

    return generated;
  };
}
