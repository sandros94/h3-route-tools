import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { conflictingHandlers } from "../fixtures/conflicting-handlers/index.ts";
import { buildApp, createFixture } from "./harness.ts";
import type { FixtureConfig } from "./harness.ts";

const notRecordPath = fileURLToPath(new URL("./fixtures/not-record.ts", import.meta.url));
const invalidDocumentError = new Error(
  "[route-tools] the OpenAPI document /_openapi.json has errors (routeTools.openapi.failOn: error)",
);

describe("routeTools", () => {
  describe("a build whose OpenAPI document has warnings", async () => {
    const [logged, failing] = await Promise.all([
      buildWithReport({}),
      buildWithReport({ routeTools: { openapi: { failOn: "warn" } } }),
    ]);

    it("logs the report, failing only with failOn warn", () => {
      const warning =
        "warning method-unresolved /h is registered for every method, as is its endpoint: register it for a method, or declare the endpoint method";

      expect(logged.failure).toBe(undefined);
      expect(logged.report).toMatch(/^\[route-tools\] \/_openapi\.json:\n/);
      expect(logged.report).toContain(warning);
      expect(failing.failure).toEqual(
        new Error(
          "[route-tools] the OpenAPI document /_openapi.json has warnings or errors (routeTools.openapi.failOn: warn)",
        ),
      );
      expect(failing.report).toContain(warning);
    });
  });

  describe("a build whose OpenAPI document has errors", async () => {
    const [conflicting, unregistered] = await Promise.all([
      buildWithReport({ handlers: conflictingHandlers }),
      buildWithReport({ routeTools: { register: [{ route: "/broken", handler: notRecordPath }] } }),
    ]);

    it("fails on an error diagnostic, as failOn defaults to error", () => {
      expect(conflicting.failure).toEqual(invalidDocumentError);
      expect(conflicting.report).toContain("error path-template-conflict POST /_conflict/:key");
    });

    it("fails on a registered module whose default export is not a defineEndpoints record", () => {
      expect(unregistered.failure).toEqual(invalidDocumentError);
      expect(unregistered.report).toContain(
        `error load-failed * /broken/**: routeTools.register '/broken': the default export of '${notRecordPath}' is not a defineEndpoints record: serve a plain handler as a route file`,
      );
    });
  });
});

/** Builds the fixture, returning what the build threw and the warnings nitro logged. */
async function buildWithReport(config: FixtureConfig) {
  const nitro = await createFixture(config);
  const warnings = vi.spyOn(nitro.logger, "warn").mockImplementation(() => {});

  const failure = await buildApp(nitro).then(
    () => undefined,
    (error: unknown) => error,
  );

  return { failure, report: warnings.mock.calls.map(([message]) => String(message)).join("\n") };
}
