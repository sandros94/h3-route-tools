import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { $fetch, setup, useTestContext } from "@nuxt/test-utils/e2e";
import { afterAll, describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const rootDir = fileURLToPath(new URL(`./.tmp/${randomUUID()}`, import.meta.url));
const added = join(rootDir, "server/api/added/[id].get.ts");
const generated = new Set([".nuxt", ".output", "node_modules"]);

await cp(fixture, rootDir, {
  recursive: true,
  filter: (source) =>
    !relative(fixture, source)
      .split(/[\\/]/)
      .some((part) => generated.has(part)),
});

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
});
