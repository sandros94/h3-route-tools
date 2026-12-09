import { fileURLToPath } from "node:url";

import { startPreview } from "nitro/builder";
import { join } from "pathe";
import { afterAll, describe, expect, it, onTestFinished, vi } from "vitest";

import { FIXTURE_DIR, buildFixture, removeBuildDirs } from "./harness.ts";

const unreadRecords = fileURLToPath(new URL("../fixtures/unread-records/", import.meta.url));

describe("client schemas of a registered record the extraction cannot read", () => {
  afterAll(removeBuildDirs);

  it("warns of what it cannot read, and of a server-only name at the call of its route, whose page then fails to load", async () => {
    vi.stubEnv("FORCE_HYPERLINK", "0");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const record = join(unreadRecords, "record.ts");

    const { result: buildDir, output } = await captureOutput(() =>
      buildWithUnreadRecord("item.vue", "stock.vue", "tag.vue"),
    );

    for (const line of [
      `client schema left out: ${record}:11:27 /api/unread/item: the endpoint definition is not an object literal`,
      `client schema left out: ${record}:12:13 /api/unread/admin: \`/admin\` is not a \`defineEndpoint\` or \`defineEndpoints\` call of this file`,
      // One warning for the parts an imported `validate` leaves out
      `client schema left out: ${record}:13:45 /api/unread/note POST: \`validate\` is not an object literal`,
      `client schema left out: ${record}:16:45 /api/unread/draft POST body application/json: \`Draft\` is reassigned at the top level`,
    ]) {
      expect(output.split(line)).toHaveLength(2);
    }
    expect(output).toContain(
      `getEndpointSchemas: the endpoint serving ALL '/api/unread/item' could not be read, so ALL has no schemas: ${record}:11:27: the endpoint definition is not an object literal (at ${join(unreadRecords, "item.vue")}:2:17)`,
    );
    // Only at the call of the route using it, not at another path of the same record
    expect(output.match(/`products`, used in/g)).toHaveLength(1);
    expect(output).toContain(
      `getEndpointSchemas: \`products\`, used in ${record}:25:21, is a server auto-import the app does not have. Where the schemas of '/api/unread/stock' use it at the top level, this page fails to load them. Where they use it inside a function, such as a refinement, validating with them throws. If you need it in both the app and the server, move it to \`shared/utils/\` (at ${join(unreadRecords, "stock.vue")}:2:17)`,
    );
    // A shared util both sides auto-import is not one
    expect(output).not.toContain("`NoteText`, used in");

    const preview = await startPreview({
      rootDir: FIXTURE_DIR,
      outputDir: join(buildDir, "output"),
    });
    const render = async (path: string) =>
      preview.fetch(new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }));

    const { result: stock, output: logs } = await captureOutput(() => render("/unread/stock"));

    expect(stock.status).toBe(500);
    expect(logs).toContain("products is not defined");
    expect((await render("/unread/tag")).status).toBe(200);
  });

  it("fails the build at the call of a path a nested record it cannot read may serve", async () => {
    await expect(buildWithUnreadRecord("admin.vue")).rejects.toThrow(
      "getEndpointSchemas: '/api/unread/admin/users' may be served by the record mounted at '/api/unread/admin', whose paths could not be read",
    );
  });
});

/** Builds the app with the unread record registered at `/api/unread`, and each page served under `/unread/`, returning its build dir. */
async function buildWithUnreadRecord(...pages: string[]): Promise<string> {
  return buildFixture({
    // Nuxt silences its logs under test, the Vite warnings with them
    logLevel: "info",
    // Added to the fixture's own registered records
    routeTools: { register: [{ route: "/api/unread", handler: join(unreadRecords, "record.ts") }] },
    hooks: {
      "pages:extend"(routes) {
        for (const page of pages) {
          routes.push({
            path: `/unread/${page.replace(".vue", "")}`,
            file: join(unreadRecords, page),
          });
        }
      },
    },
  });
}

/** What `run` resolves to, and what it prints, through the process streams or `console`, which Nuxt's logger may write to instead. */
async function captureOutput<T>(run: () => Promise<T>): Promise<{ result: T; output: string }> {
  const spies = [
    vi.spyOn(process.stderr, "write"),
    vi.spyOn(process.stdout, "write"),
    ...(["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method)),
  ];

  try {
    const result = await run();
    const output = spies
      .flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(" ")))
      .join("\n");
    return { result, output };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}
