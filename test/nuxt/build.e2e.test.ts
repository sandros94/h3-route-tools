import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { $fetch, createPage, setup } from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vitest";

import { FIXTURE_DIR, readMatchingScripts, toParagraphs, useNuxtOptions } from "./harness.ts";

const GENERATOR_MARKERS = /generateOpenAPIDocument|path-template-conflict/;
// Text of the fixture's handlers and server utilities, which the client schemas leave out
const SERVER_MARKERS = /Not enough stock|randomUUID|Keeps coffee warm|requireProduct|saved: true/;

describe("a built app", async () => {
  await setup({ rootDir: FIXTURE_DIR, browser: true });

  it("calls the endpoints in-process during SSR, with the request headers except through $endpointFetch", async () => {
    const page = await loadPage("/me", { cookie: "session=abc" });

    expect(page).toEqual({
      "composable-session": "abc",
      "composable-network": "false",
      "request-session": "abc",
      "request-network": "false",
      "global-session": "anonymous",
      "global-network": "false",
    });
    expect(await $fetch("/api/me", { headers: { cookie: "session=abc" } })).toEqual({
      session: "abc",
      network: true,
    });
  });

  it("keys each useEndpointFetch call site by its resolved router params", async () => {
    const mug = await loadPage("/product?sku=mug");
    const again = await loadPage("/product?sku=mug");
    const tee = await loadPage("/product?sku=tee");
    const keys = mug.keys!.split(",");
    const teeKeys = tee.keys!.split(",");

    expect([mug.product, mug.twin, tee.product, tee.twin]).toEqual(["mug", "mug", "tee", "tee"]);
    expect(new Set(keys).size).toBe(2);
    expect(again.keys).toBe(mug.keys);
    expect(teeKeys).not.toContain(keys[0]);
    expect(teeKeys).not.toContain(keys[1]);
  });

  it("hydrates useEndpointFetch from the payload and refetches when the router params change", async () => {
    const served = await loadPage("/product?sku=mug");
    const page = await createPage("/product?sku=mug");
    const readText = (id: string) => page.textContent(`#${id}`);

    expect(await readText("keys")).toBe(served.keys);
    expect(await readText("requests")).toBe("0");

    await page.click("#next");

    await expect.poll(() => readText("twin")).toBe("tee");
    expect(await readText("product")).toBe("tee");
    expect(await readText("requests")).toBe("2");

    await page.close();
  });

  it("serves the defineEndpoints record of a layer the app registers through the layer alias", async () => {
    expect(await $fetch("/api/catalog/mug/reviews")).toEqual([
      { sku: "mug", rating: 5, text: "Keeps coffee warm" },
    ]);
  });

  it("documents the routes and OpenAPI configs of every layer", async () => {
    const openapi = await $fetch<{
      info: object;
      tags: { name: string }[];
      paths: Record<string, unknown>;
    }>("/_openapi.json");

    expect(Object.keys(openapi.paths).sort()).toEqual([
      "/api/catalog/search",
      "/api/catalog/{sku}",
      "/api/catalog/{sku}/reviews",
      "/api/go",
      "/api/hop",
      "/api/me",
      "/api/notes",
      "/api/orders",
      "/api/search",
    ]);
    expect(openapi.info).toEqual({
      title: "Fixture",
      version: "2.0.0",
      description: "An app extending a layer",
    });
    expect(openapi.tags.map(({ name }) => name).sort()).toEqual(["catalog", "orders"]);
  });

  it("prerenders the document and leaves the generator out of the server", async () => {
    const outputDir = useNuxtOptions().nitro.output!.dir!;
    const prerendered = JSON.parse(await readFile(join(outputDir, "public/_openapi.json"), "utf8"));

    expect(await $fetch("/_openapi.json")).toEqual(prerendered);
    expect(await readMatchingScripts(join(outputDir, "server"), GENERATOR_MARKERS)).toEqual([]);
  });

  it("validates on the client with the endpoints' input schemas, without their server code", async () => {
    const publicDir = join(useNuxtOptions().nitro.output!.dir!, "public");

    expect(await loadPage("/schemas")).toEqual({
      "invalid": "2",
      "valid": "yes",
      // The stocked schema imports a server util, which ships to the browser as from any app module
      "note-media": "application/json,application/x-stocked+json",
      // The shared util the endpoint auto-imports, which the app auto-imports too
      "note-invalid": "1",
    });
    expect(await readMatchingScripts(publicDir, /sku: string\(\)|\.min\(1\)/)).not.toEqual([]);
    expect(await readMatchingScripts(publicDir, SERVER_MARKERS)).toEqual([]);
    // Only the schemas of the routes a page reads ship, not the reviews' the page never reads
    expect(await readMatchingScripts(publicDir, /\brating\b/)).toEqual([]);
  });

  it("leaves the route types to the Nuxt module, the nitro module it installs writing none", () => {
    const { buildDir } = useNuxtOptions();

    expect(existsSync(join(buildDir, "route-tools/routes.d.ts"))).toBe(true);
    expect(existsSync(join(buildDir, "types/route-tools.d.ts"))).toBe(false);
    expect(existsSync(join(buildDir, "types/route-tools.check.ts"))).toBe(false);
  });
});

/** The text of each paragraph of a page the app renders, by its `id`. */
async function loadPage(path: string, headers: Record<string, string> = {}) {
  return toParagraphs(await $fetch<string>(path, { headers: { accept: "text/html", ...headers } }));
}
