import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it, vi } from "vitest";

import { buildFixture, removeBuildDirs } from "./harness.ts";

const unreadRecords = fileURLToPath(new URL("../fixtures/unread-records/", import.meta.url));

describe("client schemas of a registered record the extraction cannot read", () => {
  afterAll(removeBuildDirs);

  it("warns of what it cannot read, and of a server-only name at the call of its route, and builds", async () => {
    const output = await captureBuildOutput("item.vue", "stock.vue", "tag.vue");

    expect(output).toContain(
      "useEndpointSchemas: the endpoint serving ALL '/api/unread/item' could not be read, so ALL has no schemas",
    );
    // One warning for the parts an imported `validate` leaves out
    expect(
      output.match(/\/api\/unread\/note POST: `validate` is not an object literal/g),
    ).toHaveLength(1);
    // Only at the call of the route using it, not at another path of the same record
    expect(output.match(/`products`, used in/g)).toHaveLength(1);
    expect(output).toMatch(
      /useEndpointSchemas: `products`, used in \S*record\.ts:\d+:\d+, is a server auto-import the app does not have, so this page fails to load the schemas of '\/api\/unread\/stock'/,
    );
    // A shared util both sides auto-import is not one
    expect(output).not.toContain("`NoteText`, used in");
  });

  it("fails the build at the call of a path a nested record it cannot read may serve", async () => {
    await expect(buildWithUnreadRecord("admin.vue")).rejects.toThrow(
      "useEndpointSchemas: '/api/unread/admin/users' may be served by the record mounted at '/api/unread/admin', whose paths could not be read",
    );
  });
});

/** Builds the app with the unread record registered at `/api/unread`, and each page served under `/unread/`. */
async function buildWithUnreadRecord(...pages: string[]): Promise<void> {
  await buildFixture({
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

/** What a build prints, through the process streams or `console`, which Nuxt's logger may write to instead. */
async function captureBuildOutput(...pages: string[]): Promise<string> {
  const spies = [
    vi.spyOn(process.stderr, "write"),
    vi.spyOn(process.stdout, "write"),
    ...(["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method)),
  ];

  try {
    await buildWithUnreadRecord(...pages);

    return spies
      .flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(" ")))
      .join("\n");
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}
