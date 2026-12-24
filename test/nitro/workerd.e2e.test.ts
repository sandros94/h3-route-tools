import { existsSync } from "node:fs";

import { Miniflare } from "miniflare";
import { join } from "pathe";
import { afterAll, describe, expect, it } from "vitest";

import { findOpenAPIErrors, getOperationIds } from "../core/openapi/oas-validator.ts";
import { buildApp, createFixture, findGeneratorFiles } from "./harness.ts";

describe("routeTools", () => {
  describe("an app built for workerd with the OpenAPI mode jit", async () => {
    const nitro = await createFixture({
      preset: "cloudflare-module",
      routeTools: { openapi: { mode: "jit" } },
    });
    await buildApp(nitro);
    const { serverDir, publicDir } = nitro.options.output;

    const worker = new Miniflare({
      modules: true,
      modulesRules: [{ type: "ESModule", include: ["**/*.mjs"] }],
      modulesRoot: serverDir,
      scriptPath: join(serverDir, "index.mjs"),
      compatibilityDate: "2026-07-30",
      compatibilityFlags: ["nodejs_compat"],
      assets: { directory: publicDir, binding: "ASSETS", routerConfig: { has_user_worker: true } },
    });
    afterAll(() => worker.dispose());
    const fetchWorker = (path: string) => worker.dispatchFetch(new URL(path, "http://localhost"));

    it("ships the generator instead of a prerendered document", async () => {
      expect(existsSync(join(publicDir, "_openapi.json"))).toBe(false);
      expect(await findGeneratorFiles(serverDir)).not.toEqual([]);
    });

    it("generates the document on request and serves the registered records", async () => {
      const document = (await (await fetchWorker("/_openapi.json")).json()) as { paths: object };

      expect(Object.keys(document.paths)).toContain("/api/projects");
      expect(findOpenAPIErrors(document)).toEqual([]);
      expect(getOperationIds(document)).toEqual(["getNote", "updateNote"]);

      expect(await (await fetchWorker("/api/projects")).text()).toBe('[{"id":"web"}]');
    });
  });
});
