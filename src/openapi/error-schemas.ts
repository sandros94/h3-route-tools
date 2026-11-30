import type { SchemaObject } from "./types.ts";

const ISSUE_PATH_KEY: SchemaObject = {
  anyOf: [
    { type: "string" },
    { type: "number" },
    {
      type: "object",
      properties: { key: { type: ["string", "number"] } },
      required: ["key"],
    },
  ],
};

/**
 * The JSON bodies of the errors h3 answers on its own, documented under `components.schemas`:
 *
 * - `ValidationError`: the 400 of a request part failing its schema, or of an unreadable body
 * - `HTTPError`: any other h3 error, such as the 415 of an undeclared media type
 * - `InternalServerError`: the opaque 500 of any thrown error that is not an `HTTPError`, such as a handler return failing its response schema. h3 sends a `message`, nitro's production error handler does not.
 *
 * @example
 * ERROR_SCHEMAS.ValidationError; // { type: "object", properties: { status, statusText, message, data }, ... }
 */
export const ERROR_SCHEMAS = {
  HTTPError: {
    type: "object",
    properties: {
      status: { type: "integer" },
      statusText: { type: "string" },
      message: { type: "string" },
      data: {},
    },
    required: ["status", "message"],
  },
  InternalServerError: {
    type: "object",
    properties: {
      status: { type: "integer", const: 500 },
      unhandled: { type: "boolean", const: true },
      message: { type: "string" },
    },
    required: ["status", "unhandled"],
  },
  ValidationError: {
    type: "object",
    properties: {
      status: { type: "integer" },
      statusText: { type: "string" },
      message: { type: "string" },
      data: {
        type: "object",
        properties: {
          message: { type: "string" },
          issues: {
            type: "array",
            items: {
              type: "object",
              properties: {
                message: { type: "string" },
                path: { type: "array", items: ISSUE_PATH_KEY },
              },
              required: ["message"],
            },
          },
        },
        required: ["message", "issues"],
      },
    },
    required: ["status", "message"],
  },
} as const satisfies Record<string, SchemaObject>;

/**
 * The name of a shared error schema, see {@link ERROR_SCHEMAS}.
 *
 * @example
 * const name: ErrorSchemaName = "ValidationError";
 */
export type ErrorSchemaName = keyof typeof ERROR_SCHEMAS;
