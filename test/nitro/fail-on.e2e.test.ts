import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { conflictingHandlers } from "../fixtures/conflicting-handlers/index.ts";
import { buildApp, createFixture } from "./harness.ts";

const notRecord = fileURLToPath(new URL("./fixtures/not-record.ts", import.meta.url));
const failed = new Error(
  "[route-tools] the OpenAPI document /_openapi.json has errors (routeTools.openapi.failOn: error)",
);

async function failedBuild(config: Parameters<typeof createFixture>[0]) {
  const nitro = await createFixture(config);
  const warn = vi.spyOn(nitro.logger, "warn").mockImplementation(() => {});
  const failure = await buildApp(nitro).then(
    () => undefined,
    (error: unknown) => error,
  );
  return { failure, report: warn.mock.calls.map(([message]) => String(message)).join("\n") };
}

describe("a build whose OpenAPI document has errors", async () => {
  const [conflicting, unregistered] = await Promise.all([
    failedBuild({ handlers: conflictingHandlers }),
    failedBuild({ routeTools: { register: [{ route: "/broken", handler: notRecord }] } }),
  ]);

  it("fails on an error diagnostic, as failOn defaults to error", () => {
    expect(conflicting.failure).toEqual(failed);
    expect(conflicting.report).toContain("error path-template-conflict POST /_conflict/:key");
  });

  it("fails on a registered module whose default export is not a defineEndpoints record", () => {
    expect(unregistered.failure).toEqual(failed);
    expect(unregistered.report).toContain(
      `error load-failed * /broken/**: routeTools.register '/broken': the default export of '${notRecord}' is not a defineEndpoints record: serve a plain handler as a route file`,
    );
  });
});
