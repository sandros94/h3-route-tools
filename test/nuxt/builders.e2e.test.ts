import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  $fetch,
  clearServerLogs,
  createPage,
  getServerLogs,
  setup,
  url,
  useTestContext,
} from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vitest";

// Text of the fixture's handlers and server utilities, which the client schemas leave out. Not h3's `randomUUID`: the catalog util a schema imports brings h3 along, which these builders tree-shake less than Vite does
const SERVER_MARKERS = /Not enough stock|Keeps coffee warm|requireProduct|saved: true/;

const SCHEMAS = {
  "invalid": "2",
  "valid": "yes",
  "note-media": "application/json,application/x-stocked+json",
  "note-invalid": "1",
};

function rendered(html: string): Record<string, string | undefined> {
  return Object.fromEntries(
    [...html.matchAll(/<p id="([\w-]+)">([^<]*)<\/p>/g)].map(([, id, text]) => [id, text]),
  );
}

async function filesMatching(dir: string, pattern: RegExp): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    if (
      entry.isFile() &&
      /\.m?js$/.test(entry.name) &&
      pattern.test(await readFile(path, "utf8"))
    ) {
      found.push(path);
    }
  }
  return found;
}

const rootDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));

function publicDir(): string {
  return join(useTestContext().nuxt!.options.nitro.output!.dir!, "public");
}

describe("an app built with webpack", async () => {
  await setup({ rootDir, browser: true, nuxtConfig: { builder: "webpack" } });

  it("validates with the endpoints' input schemas during SSR and on the client, without their server code", async () => {
    expect(
      rendered(await $fetch<string>("/schemas", { headers: { accept: "text/html" } })),
    ).toEqual(SCHEMAS);
    const errors: string[] = [];
    const page = await createPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") errors.push(message.text());
    });
    await page.goto(url("/schemas"), { waitUntil: "hydration" });
    const hydrated = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll("p[id]")].map((node) => [node.id, node.textContent]),
      ),
    );
    await page.close();
    expect(hydrated).toEqual(SCHEMAS);
    expect(errors).toEqual([]);
    expect(await filesMatching(publicDir(), /\.min\(1\)/)).not.toEqual([]);
    expect(await filesMatching(publicDir(), SERVER_MARKERS)).toEqual([]);
    expect(await filesMatching(publicDir(), /\brating\b/)).toEqual([]);
  });
});

describe("an app built with rspack", async () => {
  await setup({ rootDir, nuxtConfig: { builder: "rspack" } });

  it("builds the client schemas without their server code", async () => {
    expect(await filesMatching(publicDir(), /\.min\(1\)/)).not.toEqual([]);
    expect(await filesMatching(publicDir(), SERVER_MARKERS)).toEqual([]);
    expect(await filesMatching(publicDir(), /\brating\b/)).toEqual([]);
  });

  // docs/limitations/nuxt.md: Nuxt does not auto-import in its build dir's modules under rspack
  it("leaves the client schemas without the app's auto-imports", async () => {
    clearServerLogs();
    await expect($fetch("/schemas", { headers: { accept: "text/html" } })).rejects.toMatchObject({
      status: 500,
    });
    expect(getServerLogs().join("\n")).toContain("NoteText is not defined");
  });
});
