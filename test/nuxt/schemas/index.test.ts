import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Nuxt } from "@nuxt/schema";
import type { RegisteredRecord, ServedRoute } from "h3-route-tools/nitro";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { generateClientSchemas } from "../../../src/nuxt/schemas/index.ts";
import type { Generation } from "../../../src/nuxt/schemas/index.ts";

/** The column of `validate`'s value in an endpoint file `writeEndpoint` writes. */
const COLUMN = 'export default defineEndpoint({ method: "POST", validate: '.length + 1;

describe("generateClientSchemas", () => {
  it("reuses the reads and renders of the files whose contents are the same", () => {
    const { nuxt, rootDir, notes, tags, routes } = createApp();

    const first = generateClientSchemas(nuxt, { routes, records: [] });
    const same = generateClientSchemas(nuxt, { routes, records: [], previous: first });

    expect(same.templates).toEqual(first.templates);
    expect(getExtraction(same, notes)).toBe(getExtraction(first, notes));
    expect(getExtraction(same, tags)).toBe(getExtraction(first, tags));

    writeEndpoint(rootDir, "notes.post.ts", "{ body: z.object({ text: z.string().min(1) }) }");
    const changed = generateClientSchemas(nuxt, { routes, records: [], previous: same });

    expect(getExtraction(changed, notes)).not.toBe(getExtraction(same, notes));
    expect(getExtraction(changed, tags)).toBe(getExtraction(same, tags));
    expect([...changed.templates.values()].join("\n")).toContain("z.string().min(1)");
    expect(changed.templates).not.toEqual(same.templates);
  });

  it("keeps only what the routes use", () => {
    const { nuxt, notes, tags, routes } = createApp();

    const both = generateClientSchemas(nuxt, { routes, records: [] });
    const tagsOnly = generateClientSchemas(nuxt, {
      routes: [routes[1]],
      records: [],
      previous: both,
    });

    expect(getExtraction(tagsOnly, notes)).toBeUndefined();
    expect(getExtraction(tagsOnly, tags)).toBe(getExtraction(both, tags));
    expect([...tagsOnly.routes.keys()]).toEqual(["/api/tags"]);
    expect([...tagsOnly.scripts.keys()].every((source) => both.scripts.has(source))).toBe(true);
    expect(tagsOnly.scripts.size).toBeLessThan(both.scripts.size);
  });

  it("reports each schema left out once per place and reason, and each record that does not resolve", () => {
    vi.stubEnv("FORCE_HYPERLINK", "0");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const { nuxt, rootDir } = createApp();
    const drafts = writeEndpoint(rootDir, "drafts.post.ts", "{ body: await loadBody() }");
    const imports = writeEndpoint(rootDir, "imports.post.ts", "shared");
    const routes: ServedRoute[] = [
      { route: "/api/drafts", method: "POST", handler: drafts },
      { route: "/api/imports", method: "POST", handler: imports },
    ];
    const specifier = "#layers/nope/server/api";
    const records: RegisteredRecord[] = [
      { route: "/api/missing", handler: specifier, specifier, module: specifier },
    ];

    const { refused, records: unread } = generateClientSchemas(nuxt, { routes, records });

    expect(refused).toEqual([
      `client schema left out: ~~/server/api/drafts.post.ts:2:${COLUMN + 8} /api/drafts POST body: it awaits at the top level`,
      `client schema left out: ~~/server/api/imports.post.ts:2:${COLUMN} /api/imports POST: \`validate\` is not an object literal`,
      "client schemas left out: record '/api/missing': '#layers/nope/server/api' does not resolve",
    ]);
    expect(unread).toEqual([
      { mount: "/api/missing", reason: "'#layers/nope/server/api' does not resolve" },
    ]);
  });
});

/** An app root with the endpoints `notes.post.ts` and `tags.post.ts`, removed after the test, and a Nuxt stub with its `~~` alias. */
function createApp() {
  const rootDir = mkdtempSync(join(tmpdir(), "route-tools-generate-"));
  onTestFinished(() => rmSync(rootDir, { recursive: true, force: true }));
  const nuxt = { options: { rootDir, alias: { "~~": rootDir } } } as unknown as Nuxt;
  const notes = writeEndpoint(rootDir, "notes.post.ts", "{ body: z.object({ text: z.string() }) }");
  const tags = writeEndpoint(rootDir, "tags.post.ts", "{ body: z.object({ name: z.string() }) }");
  const routes = [
    { route: "/api/notes", method: "POST", handler: notes },
    { route: "/api/tags", method: "POST", handler: tags },
  ] as const;

  return { nuxt, rootDir, notes, tags, routes };
}

/** Writes a POST endpoint validated by `validate` to `server/api/<file>`, and returns its path. */
function writeEndpoint(rootDir: string, file: string, validate: string): string {
  const path = join(rootDir, "server/api", file);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `import { z } from "zod";\nexport default defineEndpoint({ method: "POST", validate: ${validate}, handler: () => null });\n`,
  );

  return path;
}

/** The extraction a generation holds for a file, `undefined` when it holds none. */
function getExtraction(generation: Generation, file: string) {
  return [...generation.files].find(([key]) => key.endsWith(`\0${file}`))?.[1].extraction;
}
