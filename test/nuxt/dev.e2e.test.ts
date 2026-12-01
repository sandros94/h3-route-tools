import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { $fetch, setup, useTestContext } from "@nuxt/test-utils/e2e";
import { afterAll, describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const rootDir = fileURLToPath(new URL(`./.tmp/${randomUUID()}`, import.meta.url));
const added = join(rootDir, "server/api/added/[id].get.ts");
const drafts = join(rootDir, "server/api/drafts.post.ts");
const titles = join(rootDir, "shared/utils/titles.ts");
const serverTitles = join(rootDir, "server/utils/drafts.ts");
const generated = new Set([".nuxt", ".output", "node_modules"]);

await cp(fixture, rootDir, {
  recursive: true,
  filter: (source) =>
    !relative(fixture, source)
      .split(/[\\/]/)
      .some((part) => generated.has(part)),
});

await mkdir(dirname(titles), { recursive: true });
await writeFile(
  titles,
  'import { z } from "zod";\n\nexport const DraftTitle = z.string().min(3);\n',
);
await mkdir(dirname(serverTitles), { recursive: true });
await writeFile(
  serverTitles,
  'import { z } from "zod";\n\nexport const ServerTitle = z.string().min(3);\n',
);

describe("an app in dev", async () => {
  afterAll(() => rm(rootDir, { recursive: true, force: true }));
  await setup({ rootDir, dev: true });

  it("follows added and removed route files in the OpenAPI document and the generated types", async () => {
    const { buildDir } = useTestContext().nuxt!.options;
    const documented = async () =>
      Object.keys((await $fetch<{ paths: object }>("/_openapi.json")).paths).includes(
        "/api/added/{id}",
      );
    const typed = async (file: string) =>
      (await readFile(join(buildDir, "route-tools", file), "utf8")).includes('"/api/added/:id"');
    const follows = async (present: boolean) => {
      await expect.poll(documented, { timeout: 15_000 }).toBe(present);
      await expect.poll(() => typed("routes.d.ts"), { timeout: 15_000 }).toBe(present);
      await expect.poll(() => typed("server-routes.d.ts"), { timeout: 15_000 }).toBe(present);
    };

    await follows(false);
    await mkdir(dirname(added), { recursive: true });
    await writeFile(
      added,
      'export default defineEndpoint({ method: "GET", handler: () => ({ added: true }) });\n',
    );
    await follows(true);
    await rm(dirname(added), { recursive: true, force: true });
    await follows(false);
  });

  it("follows endpoint changes in the client schemas", async () => {
    const { buildDir } = useTestContext().nuxt!.options;
    const dir = join(buildDir, "route-tools/schemas/files");
    const typed = async () =>
      (await readFile(join(buildDir, "route-tools/schemas.d.ts"), "utf8")).includes(
        '"/api/drafts"',
      );
    const generated = async () =>
      (
        await Promise.all(
          (await readdir(dir)).map((name) => readFile(join(dir, name), "utf8").catch(() => "")),
        )
      ).join("\n");
    const endpoint = (body: string, imports = "") =>
      writeFile(
        drafts,
        `import { z } from "zod";\n${imports}\nexport default defineEndpoint({\n  method: "POST",\n  validate: { body: ${body} },\n\n  handler: () => null,\n});\n`,
      );

    await endpoint("z.object({ title: z.string() })");
    await expect.poll(typed, { timeout: 15_000 }).toBe(true);
    await endpoint("z.object({ title: z.string(), pages: z.number() })");
    await expect.poll(generated, { timeout: 15_000 }).toContain("pages: z.number()");

    // An import stays as written, for the app to resolve
    await endpoint(
      "z.object({ title: ServerTitle })",
      'import { ServerTitle } from "~~/server/utils/drafts";\n',
    );
    await expect
      .poll(generated, { timeout: 15_000 })
      .toContain('import { ServerTitle } from "~~/server/utils/drafts";');
    // A name the file does not import is left to the app's auto-imports, checked during dev
    await endpoint("z.object({ title: DraftTitle })");
    await expect
      .poll(generated, { timeout: 15_000 })
      .toContain('if (import.meta.dev && typeof DraftTitle === "undefined")');

    await rm(drafts);
    await expect.poll(typed, { timeout: 15_000 }).toBe(false);
  });
});
