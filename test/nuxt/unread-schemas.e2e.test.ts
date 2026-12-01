import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildNuxt, loadNuxt } from "@nuxt/kit";
import type { NuxtConfig } from "@nuxt/schema";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { ModuleOptions } from "../../src/nuxt/options.ts";

const rootDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const records = fileURLToPath(new URL("../fixtures/unread-records/", import.meta.url));
const buildDirs: string[] = [];

afterAll(() => Promise.all(buildDirs.map((dir) => rm(dir, { recursive: true, force: true }))));

/** Builds the app with the unread record registered at `/api/unread`, and `page` served at `/unread`. */
async function build(page: string): Promise<void> {
  const buildDir = join(rootDir, ".nuxt/test", randomUUID());
  buildDirs.push(buildDir);
  const overrides: NuxtConfig & { routeTools: ModuleOptions } = {
    buildDir,
    // Nuxt silences its logs under test, the Vite warnings with them
    logLevel: "info",
    // Added to the fixture's own registered records
    routeTools: { register: [{ route: "/api/unread", handler: join(records, "record.ts") }] },
    hooks: {
      "pages:extend"(pages) {
        pages.push({ path: "/unread", file: join(records, page) });
      },
    },
    nitro: { output: { dir: join(buildDir, "output") } },
  };
  const nuxt = await loadNuxt({ cwd: rootDir, overrides });
  try {
    await buildNuxt(nuxt);
  } finally {
    await nuxt.close();
  }
}

describe("client schemas of a registered record the extraction cannot read", () => {
  it("warns of what it cannot read and of a server-only name, and builds", async () => {
    const stderr = vi.spyOn(process.stderr, "write");
    const stdout = vi.spyOn(process.stdout, "write");
    try {
      await build("item.vue");
      const output = [...stderr.mock.calls, ...stdout.mock.calls]
        .map(([chunk]) => String(chunk))
        .join("");
      expect(output).toContain(
        "useEndpointSchemas: the endpoint serving ALL '/api/unread/item' could not be read, so ALL has no schemas",
      );
      // One warning for the parts an imported `validate` leaves out
      expect(
        output.match(/\/api\/unread\/note POST: `validate` is not an object literal/g),
      ).toHaveLength(1);
      expect(output).toMatch(
        /client schemas: `products`, used in \S*record\.ts:\d+:\d+, is a server auto-import the app does not have/,
      );
      // A shared util both sides auto-import is not one
      expect(output).not.toContain("`NoteText`, used in");
    } finally {
      stderr.mockRestore();
      stdout.mockRestore();
    }
  });

  it("fails the build at the call of a path a nested record it cannot read may serve", async () => {
    await expect(build("admin.vue")).rejects.toThrow(
      "useEndpointSchemas: '/api/unread/admin/users' may be served by the record mounted at '/api/unread/admin', whose paths could not be read",
    );
  });
});
