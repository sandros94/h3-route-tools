import { describe, expect, it } from "vitest";

import { DIAGNOSTIC_SEVERITY, formatDiagnostics } from "../../src/openapi/diagnostics.ts";

describe("DIAGNOSTIC_SEVERITY", () => {
  it("defaults every code to a severity", () => {
    expect(DIAGNOSTIC_SEVERITY).toEqual({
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
      "parameters-unsupported": "warning",
      "header-parameter-ignored": "info",
      "response-headers-unsupported": "warning",
      "response-header-ignored": "info",
      "body-probe-failed": "warning",
      "record-shadowed": "warning",
    });
  });
});

describe("formatDiagnostics", () => {
  it("formats one diagnostic per line, with its location", () => {
    const formatted = formatDiagnostics([
      {
        code: "component-conflict",
        severity: "error",
        route: "/b",
        method: "POST",
        pointer: "/paths/~1b/post/requestBody/content/application~1json/schema",
        message: "the schema of component 'User' differs",
      },
      {
        code: "method-unresolved",
        severity: "warning",
        route: "/ping",
        message: "/ping is method-less",
      },
      {
        code: "body-probe-failed",
        severity: "warning",
        route: "/b",
        method: "POST",
        pointer: "/paths/~1b/post/requestBody/required",
        message: "the body schema of application/json (zod) threw on a body-less request: boom",
      },
    ]);

    expect(formatted).toBe(
      [
        "error component-conflict the schema of component 'User' differs (at #/paths/~1b/post/requestBody/content/application~1json/schema)",
        "warning method-unresolved /ping is method-less",
        "warning body-probe-failed the body schema of application/json (zod) threw on a body-less request: boom (at #/paths/~1b/post/requestBody/required)",
      ].join("\n"),
    );
  });
});
