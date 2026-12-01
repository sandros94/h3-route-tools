import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { $fetch, createPage, setup, useTestContext } from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vitest";

const GENERATOR_MARKERS = /generateOpenAPIDocument|path-template-conflict/;
// Text of the fixture's handlers and server utilities, which the client schemas leave out
const SERVER_MARKERS = /Not enough stock|randomUUID|Keeps coffee warm|requireProduct|saved: true/;

function rendered(html: string): Record<string, string | undefined> {
  return Object.fromEntries(
    [...html.matchAll(/<p id="([\w-]+)">([^<]*)<\/p>/g)].map(([, id, text]) => [id, text]),
  );
}

async function render(path: string, headers: Record<string, string> = {}) {
  return rendered(await $fetch<string>(path, { headers: { accept: "text/html", ...headers } }));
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

function nuxtOptions() {
  return useTestContext().nuxt!.options;
}

describe("a built app", async () => {
  await setup({
    rootDir: fileURLToPath(new URL("./fixtures/app", import.meta.url)),
    browser: true,
  });

  it("calls the endpoints in-process during SSR, with the request headers except through $endpointFetch", async () => {
    const page = await render("/me", { cookie: "session=abc" });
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
    const mug = await render("/product?sku=mug");
    const again = await render("/product?sku=mug");
    const tee = await render("/product?sku=tee");
    expect([mug.product, mug.twin, tee.product, tee.twin]).toEqual(["mug", "mug", "tee", "tee"]);
    const keys = mug.keys!.split(",");
    expect(new Set(keys).size).toBe(2);
    expect(again.keys).toBe(mug.keys);
    expect(tee.keys!.split(",")).not.toContain(keys[0]);
    expect(tee.keys!.split(",")).not.toContain(keys[1]);
  });

  it("hydrates useEndpointFetch from the payload and refetches when the router params change", async () => {
    const served = await render("/product?sku=mug");
    const page = await createPage("/product?sku=mug");
    const text = (id: string) => page.textContent(`#${id}`);
    expect(await text("keys")).toBe(served.keys);
    expect(await text("requests")).toBe("0");
    await page.click("#next");
    await expect.poll(() => text("twin")).toBe("tee");
    expect(await text("product")).toBe("tee");
    expect(await text("requests")).toBe("2");
    await page.close();
  });

  it("serves the defineEndpoints record of a layer the app registers through the layer alias", async () => {
    expect(await $fetch("/api/catalog/mug/reviews")).toEqual([
      { sku: "mug", rating: 5, text: "Keeps coffee warm" },
    ]);
  });

  it("documents the routes and OpenAPI configs of every layer", async () => {
    const doc = await $fetch<{
      info: object;
      tags: { name: string }[];
      paths: Record<string, unknown>;
    }>("/_openapi.json");
    expect(Object.keys(doc.paths).sort()).toEqual([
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
    expect(doc.info).toEqual({
      title: "Fixture",
      version: "2.0.0",
      description: "An app extending a layer",
    });
    expect(doc.tags.map(({ name }) => name).sort()).toEqual(["catalog", "orders"]);
  });

  it("prerenders the document and leaves the generator out of the server", async () => {
    const output = nuxtOptions().nitro.output!.dir!;
    const prerendered = JSON.parse(await readFile(join(output, "public/_openapi.json"), "utf8"));
    expect(await $fetch("/_openapi.json")).toEqual(prerendered);
    expect(await filesMatching(join(output, "server"), GENERATOR_MARKERS)).toEqual([]);
  });

  it("validates on the client with the endpoints' input schemas, without their server code", async () => {
    expect(await render("/schemas")).toEqual({
      "invalid": "2",
      "valid": "yes",
      // The stocked schema imports a server util, which ships to the browser as from any app module
      "note-media": "application/json,application/x-stocked+json",
      // The shared util the endpoint auto-imports, which the app auto-imports too
      "note-invalid": "1",
    });
    const output = nuxtOptions().nitro.output!.dir!;
    expect(await filesMatching(join(output, "public"), /sku: string\(\)|\.min\(1\)/)).not.toEqual(
      [],
    );
    expect(await filesMatching(join(output, "public"), SERVER_MARKERS)).toEqual([]);
    // Only the schemas of the routes a page reads ship, not the reviews' the page never reads
    expect(await filesMatching(join(output, "public"), /\brating\b/)).toEqual([]);
  });

  it("leaves the route types to the Nuxt module, the nitro module it installs writing none", () => {
    const { buildDir } = nuxtOptions();
    expect(existsSync(join(buildDir, "route-tools/routes.d.ts"))).toBe(true);
    expect(existsSync(join(buildDir, "types/route-tools.d.ts"))).toBe(false);
    expect(existsSync(join(buildDir, "types/route-tools.check.ts"))).toBe(false);
  });
});
