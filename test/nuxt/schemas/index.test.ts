import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Nuxt } from "@nuxt/schema";
import { dirname, join } from "pathe";
import { describe, expect, it, onTestFinished } from "vitest";

import { generateClientSchemas } from "../../../src/nuxt/schemas/index.ts";
import type { Generation } from "../../../src/nuxt/schemas/index.ts";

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

  it("keeps only the reads and transforms of the routes it serves", () => {
    const { nuxt, notes, tags, routes } = createApp();

    const both = generateClientSchemas(nuxt, { routes, records: [] });
    const tagsOnly = generateClientSchemas(nuxt, {
      routes: [routes[1]],
      records: [],
      previous: both,
    });

    expect(getExtraction(tagsOnly, notes)).toBeUndefined();
    expect(getExtraction(tagsOnly, tags)).toBe(getExtraction(both, tags));
    expect([...tagsOnly.scripts.keys()].every((source) => both.scripts.has(source))).toBe(true);
    expect(tagsOnly.scripts.size).toBeLessThan(both.scripts.size);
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
