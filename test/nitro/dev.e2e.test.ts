import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { serveFixture } from "./harness.ts";

const ENDPOINT = `import { defineEndpoint } from "h3-route-tools";

export default defineEndpoint({ method: "GET", handler: () => ({ added: true }) });
`;

describe.each([
  { name: "bundled", builder: undefined },
  { name: "unbundled", builder: false as const },
])("an app in dev, $name", async ({ builder }) => {
  const app = await serveFixture({ builder });
  const added = join(app.rootDir, "server/routes/added/[id].get.ts");
  const documented = async () =>
    Object.hasOwn(
      ((await (await app.fetch("/_openapi.json")).json()) as { paths: object }).paths,
      "/added/{id}",
    );
  const typed = async () =>
    (await readFile(join(app.nitro.options.buildDir, "types/route-tools.d.ts"), "utf8")).includes(
      '"/added/:id"',
    );

  it("follows added and removed route files in the OpenAPI document and the route types", async () => {
    expect([await documented(), await typed()]).toEqual([false, false]);
    await mkdir(dirname(added), { recursive: true });
    const reload = app.reloaded();
    await writeFile(added, ENDPOINT);
    await reload;
    expect([await documented(), await typed()]).toEqual([true, true]);
    await rm(dirname(added), { recursive: true });
    // the bundled dev build runs on the removed file once, a dev:error the next reload recovers from
    await expect.poll(documented, { timeout: 15_000 }).toBe(false);
    await expect.poll(typed, { timeout: 15_000 }).toBe(false);
  });
});
