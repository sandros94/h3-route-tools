import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { $fetch, setup } from "@nuxt/test-utils/e2e";
import { afterAll, describe, expect, it } from "vitest";

import { FIXTURE_DIR, useNuxtOptions } from "./harness.ts";

const GENERATED_DIRS = new Set([".nuxt", ".output", "node_modules"]);

const rootDir = fileURLToPath(new URL(`./.tmp/${randomUUID()}`, import.meta.url));
const addedRoute = join(rootDir, "server/api/added/[id].get.ts");
const draftsRoute = join(rootDir, "server/api/drafts.post.ts");
const sharedTitles = join(rootDir, "shared/utils/titles.ts");
const serverTitles = join(rootDir, "server/utils/drafts.ts");

describe("an app in dev", async () => {
  await cp(FIXTURE_DIR, rootDir, {
    recursive: true,
    filter: (source) =>
      !relative(FIXTURE_DIR, source)
        .split(/[\\/]/)
        .some((part) => GENERATED_DIRS.has(part)),
  });
  await mkdir(dirname(sharedTitles), { recursive: true });
  await writeFile(
    sharedTitles,
    'import { z } from "zod";\n\nexport const DraftTitle = z.string().min(3);\n',
  );
  await mkdir(dirname(serverTitles), { recursive: true });
  await writeFile(
    serverTitles,
    'import { z } from "zod";\n\nexport const ServerTitle = z.string().min(3);\n',
  );
  afterAll(() => rm(rootDir, { recursive: true, force: true }));
  await setup({ rootDir, dev: true });

  it("follows added and removed route files in the OpenAPI document and the generated types", async () => {
    const { buildDir } = useNuxtOptions();
    const isTyped = async (file: string) =>
      (await readFile(join(buildDir, "route-tools", file), "utf8")).includes('"/api/added/:id"');
    const expectAddedRoute = async (isPresent: boolean) => {
      await expect.poll(isDocumented, { timeout: 15_000 }).toBe(isPresent);
      await expect.poll(() => isTyped("routes.d.ts"), { timeout: 15_000 }).toBe(isPresent);
      await expect.poll(() => isTyped("server-routes.d.ts"), { timeout: 15_000 }).toBe(isPresent);
    };

    await expectAddedRoute(false);

    await mkdir(dirname(addedRoute), { recursive: true });
    await writeFile(
      addedRoute,
      'export default defineEndpoint({ method: "GET", handler: () => ({ added: true }) });\n',
    );

    await expectAddedRoute(true);

    await rm(dirname(addedRoute), { recursive: true, force: true });

    await expectAddedRoute(false);
  });

  it("follows endpoint changes in the client schemas", async () => {
    const { buildDir } = useNuxtOptions();
    const isTyped = async () =>
      (await readFile(join(buildDir, "route-tools/schemas.d.ts"), "utf8")).includes(
        '"/api/drafts"',
      );

    await writeDraftsRoute("z.object({ title: z.string() })");

    await expect.poll(isTyped, { timeout: 15_000 }).toBe(true);

    await writeDraftsRoute("z.object({ title: z.string(), pages: z.number() })");

    await expect
      .poll(() => readGeneratedSchemas(buildDir), { timeout: 15_000 })
      .toContain("pages: z.number()");

    // An import stays as written, for the app to resolve
    await writeDraftsRoute(
      "z.object({ title: ServerTitle })",
      'import { ServerTitle } from "~~/server/utils/drafts";\n',
    );

    await expect
      .poll(() => readGeneratedSchemas(buildDir), { timeout: 15_000 })
      .toContain('import { ServerTitle } from "~~/server/utils/drafts";');

    // A name the file does not import is left to the app's auto-imports, checked during dev
    await writeDraftsRoute("z.object({ title: DraftTitle })");

    await expect
      .poll(() => readGeneratedSchemas(buildDir), { timeout: 15_000 })
      .toContain('if (import.meta.dev && typeof DraftTitle === "undefined")');

    await rm(draftsRoute);

    await expect.poll(isTyped, { timeout: 15_000 }).toBe(false);
  });
});

/** Whether the OpenAPI document lists the added route. */
async function isDocumented(): Promise<boolean> {
  const { paths } = await $fetch<{ paths: object }>("/_openapi.json");

  return Object.keys(paths).includes("/api/added/{id}");
}

/** The generated client schema files of the build dir, joined. */
async function readGeneratedSchemas(buildDir: string): Promise<string> {
  const dir = join(buildDir, "route-tools/schemas/files");
  const sources = await Promise.all(
    (await readdir(dir)).map((name) => readFile(join(dir, name), "utf8").catch(() => "")),
  );

  return sources.join("\n");
}

/** Writes the drafts endpoint, validating its POST body with `body`, after `imports`. */
function writeDraftsRoute(body: string, imports = ""): Promise<void> {
  return writeFile(
    draftsRoute,
    `import { z } from "zod";\n${imports}\nexport default defineEndpoint({\n  method: "POST",\n  validate: { body: ${body} },\n\n  handler: () => null,\n});\n`,
  );
}
