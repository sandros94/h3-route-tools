/**
 * How serious a {@link Diagnostic} is.
 *
 * @example
 * const severity: DiagnosticSeverity = "warning";
 */
export type DiagnosticSeverity = "error" | "warning" | "info";

/**
 * Something the generator could not document exactly. `pointer` is the RFC 6901 JSON Pointer of the affected location in the document.
 *
 * @example
 * const diagnostic: Diagnostic = { code: "missing-response", severity: "info", route: "/issues", method: "GET", pointer: "/paths/~1issues/get/responses", message: "GET /issues declares no response" };
 */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly route?: string;
  readonly method?: string;
  readonly pointer?: string;
  readonly message: string;
}

/**
 * Severity overrides per diagnostic code, `off` to drop the code.
 *
 * @example
 * const diagnostics: DiagnosticConfig = { "missing-response": "off", "undocumented-route": "warning" };
 */
export type DiagnosticConfig = { readonly [C in DiagnosticCode]?: DiagnosticSeverity | "off" };

/**
 * The default severity of every diagnostic code, `off` for the codes reported only when enabled:
 *
 * - `method-unresolved`: an all-method registration of an endpoint answering every method
 * - `method-not-answered`: a registration for a method its endpoint does not answer
 * - `definition-version`: an endpoint of an incompatible h3-route-tools version
 * - `undocumented-route`: a plain h3 handler
 * - `duplicate-operation`: a second registration of a documented operation, which h3 never reaches
 * - `route-template`: a route param a path template cannot express exactly
 * - `params-mismatch`: a `validate.params` key the route does not capture
 * - `schema-unsupported`: a schema without JSON Schema, documented as `{}`
 * - `schema-conversion-failed`: a schema whose conversion threw, documented as `{}`
 * - `schema-ref-unresolved`: a local reference that resolves to nothing, a `$dynamicRef`, or a recursive reference in a parameter or header schema, left out with its siblings kept
 * - `missing-response`: an operation declaring no response
 * - `component-conflict`: a component name given to different schemas, documented as the first
 * - `component-name-invalid`: a component name OpenAPI rejects, its schema inlined
 * - `path-template-conflict`: a route naming the params of an earlier template differently, or sharing the template and a method with an earlier route that matches other paths. It is not documented.
 * - `operation-id-conflict`: an `operationId` the base document or an earlier generated operation already documents, left out
 * - `operation-field-unknown`: a field that is not an Operation Object field, which the `operation` hook or a function layer sets, left out
 * - `parameters-unsupported`: a headers schema without properties, not documented
 * - `header-parameter-ignored`: an `accept`, `content-type` or `authorization` header, which OpenAPI ignores as a parameter
 * - `response-headers-unsupported`: a response headers schema without properties, not documented
 * - `response-header-ignored`: a `content-type` response header, which OpenAPI ignores
 * - `body-probe-failed`: a body schema that threw when validating a request without body, its request body documented as required
 * - `record-shadowed`: an operation of a nitro `routeTools.register` record that another nitro route serves first. It is not documented, and only `h3-route-tools/nitro` reports it.
 *
 * @example
 * DIAGNOSTIC_SEVERITY["missing-response"]; // "info"
 */
export const DIAGNOSTIC_SEVERITY = {
  "method-unresolved": "warning",
  "method-not-answered": "warning",
  "definition-version": "warning",
  "undocumented-route": "off",
  "duplicate-operation": "warning",
  "route-template": "info",
  "params-mismatch": "warning",
  "schema-unsupported": "warning",
  "schema-conversion-failed": "error",
  "schema-ref-unresolved": "warning",
  "missing-response": "info",
  "component-conflict": "error",
  "component-name-invalid": "error",
  "path-template-conflict": "error",
  "operation-id-conflict": "error",
  "operation-field-unknown": "error",
  "parameters-unsupported": "warning",
  "header-parameter-ignored": "info",
  "response-headers-unsupported": "warning",
  "response-header-ignored": "info",
  "body-probe-failed": "warning",
  "record-shadowed": "warning",
} as const satisfies Record<string, DiagnosticSeverity | "off">;

/**
 * A diagnostic code, see {@link DIAGNOSTIC_SEVERITY}.
 *
 * @example
 * const code: DiagnosticCode = "schema-conversion-failed";
 */
export type DiagnosticCode = keyof typeof DIAGNOSTIC_SEVERITY;

/**
 * Formats diagnostics one per line, as `<severity> <code> <message>`, with the document location they affect.
 *
 * @example
 * if (diagnostics.length > 0) console.warn(formatDiagnostics(diagnostics));
 */
export function formatDiagnostics(diagnostics: readonly Diagnostic[]): string {
  return diagnostics
    .map(({ severity, code, message, pointer }) => {
      const location = pointer === undefined ? "" : ` (at #${pointer})`;
      return `${severity} ${code} ${message}${location}`;
    })
    .join("\n");
}
