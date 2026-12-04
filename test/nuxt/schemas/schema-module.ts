/*
 * Shared steps of the extraction and render tests of the client schemas: extracting and rendering
 * an endpoint file's schemas as the module does, and importing a rendered module.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { dirname, join } from "pathe";
import { onTestFinished } from "vitest";

import { extractInputSchemas } from "../../../src/nuxt/schemas/extract.ts";
import { getRefusedSchemas, renderSchemaModule } from "../../../src/nuxt/schemas/render.ts";

/** The endpoint file the schemas are extracted from. */
export const FILE = "/app/server/api/x.ts";

/** Extracts the schemas of `code` as the endpoint file `/app/server/api/x.ts`, and renders the module of `path`, the route by default. */
export function renderSchemas(
  code: string,
  {
    route = "/api/x",
    record = false,
    path = route,
  }: { route?: string; record?: boolean; path?: string } = {},
) {
  const extraction = extractInputSchemas(code, FILE, { route, record });
  const rendered = renderSchemaModule(extraction, {
    path,
    code,
    file: "server/api/x.ts",
    // As the module does: as written, a relative source made absolute
    resolve: ({ source }) => (source.startsWith(".") ? join(dirname(FILE), source) : source),
  });
  const refused = getRefusedSchemas(extraction);
  return { extraction, ...rendered, refused, reasons: refused.map(({ reason }) => reason) };
}

/** Imports a rendered schema module, its schema libraries resolved from this package. */
export async function loadSchemaModule(code: string) {
  const dir = mkdtempSync(join(tmpdir(), "route-tools-schemas-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

  let source = code;
  for (const library of ["zod", "valibot", "arktype"]) {
    const specifier = JSON.stringify(import.meta.resolve(library));
    source = source.replaceAll(`from "${library}"`, `from ${specifier}`);
  }

  writeFileSync(join(dir, "schemas.ts"), source);

  return (await import(join(dir, "schemas.ts"))).default;
}
