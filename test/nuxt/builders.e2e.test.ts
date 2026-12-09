import {
  $fetch,
  clearServerLogs,
  createPage,
  getServerLogs,
  setup,
  url,
} from "@nuxt/test-utils/e2e";
import { join } from "pathe";
import { describe, expect, it } from "vitest";

import { FIXTURE_DIR, readMatchingScripts, toParagraphs, useNuxtOptions } from "./harness.ts";

// Text of the fixture's handlers, response schemas and server data, which the client schemas leave out. Strings and property names, which survive minification. Not h3's `randomUUID`: the catalog util a schema imports brings h3 along, which these builders tree-shake less than Vite does
const SERVER_MARKERS = /Not enough stock|Keeps coffee warm|\bsaved:/;

const SCHEMAS_PAGE = {
  "invalid": "2",
  "valid": "yes",
  "json": "true",
  "form-data": "true",
  "note-media": "application/json,application/x-stocked+json",
  "note-invalid": "1",
};

describe("an app built with webpack", async () => {
  await setup({ rootDir: FIXTURE_DIR, browser: true, nuxtConfig: { builder: "webpack" } });

  it("validates with the endpoints' input schemas during SSR and on the client, without their server code", async () => {
    const publicDir = usePublicDir();
    const errors: string[] = [];
    const page = await createPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") errors.push(message.text());
    });

    const served = await $fetch<string>("/schemas", { headers: { accept: "text/html" } });
    await page.goto(url("/schemas"), { waitUntil: "hydration" });
    const hydrated = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll("p[id]")].map((node) => [node.id, node.textContent]),
      ),
    );
    await page.close();

    expect(toParagraphs(served)).toEqual(SCHEMAS_PAGE);
    expect(hydrated).toEqual(SCHEMAS_PAGE);
    expect(errors).toEqual([]);
    expect(await readMatchingScripts(publicDir, /\.min\(1\)/)).not.toEqual([]);
    expect(await readMatchingScripts(publicDir, SERVER_MARKERS)).toEqual([]);
    expect(await readMatchingScripts(publicDir, /\brating\b/)).toEqual([]);
  });
});

describe("an app built with rspack", async () => {
  await setup({ rootDir: FIXTURE_DIR, nuxtConfig: { builder: "rspack" } });

  it("builds the client schemas without their server code", async () => {
    const publicDir = usePublicDir();

    expect(await readMatchingScripts(publicDir, /\.min\(1\)/)).not.toEqual([]);
    expect(await readMatchingScripts(publicDir, SERVER_MARKERS)).toEqual([]);
    expect(await readMatchingScripts(publicDir, /\brating\b/)).toEqual([]);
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

function usePublicDir(): string {
  return join(useNuxtOptions().nitro.output!.dir!, "public");
}
