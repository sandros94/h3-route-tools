import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "obuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import config from "../build.config.ts";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const srcDir = join(rootDir, "src") + sep;
const openapiSrc = join(srcDir, "openapi") + sep;
const fetchSrc = join(srcDir, "fetch") + sep;
const rou3Src = join(srcDir, "rou3") + sep;

interface EmittedChunk {
  fileName: string;
  isEntry: boolean;
  imports: string[];
  dynamicImports: string[];
  moduleIds: string[];
}

let outDir: string;
const chunks = new Map<string, EmittedChunk>();

/** Every chunk statically or dynamically reachable from `entry`, including itself. */
function closure(entry: string): EmittedChunk[] {
  const seen = new Map<string, EmittedChunk>();
  const visit = (fileName: string) => {
    const chunk = chunks.get(fileName);
    if (!chunk || seen.has(fileName)) return;
    seen.set(fileName, chunk);
    for (const dep of [...chunk.imports, ...chunk.dynamicImports]) visit(dep);
  };
  visit(entry);
  return [...seen.values()];
}

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), "h3-route-tools-packaging-"));
  await build({
    ...config,
    cwd: rootDir,
    entries: config.entries?.map((entry) =>
      typeof entry === "string" ? entry : { ...entry, outDir },
    ),
    hooks: {
      ...config.hooks,
      rolldownConfig(cfg, ctx) {
        cfg.plugins = [
          cfg.plugins,
          {
            name: "test:capture-bundle",
            generateBundle(_options, bundle) {
              for (const output of Object.values(bundle)) {
                if (output.type === "chunk" && output.fileName.endsWith(".mjs")) {
                  chunks.set(output.fileName, output);
                }
              }
            },
          },
        ];
        return config.hooks?.rolldownConfig?.(cfg, ctx);
      },
    },
  });
}, 60_000);

afterAll(async () => {
  if (outDir) await rm(outDir, { recursive: true, force: true });
});

describe("package exports", () => {
  it("point at files emitted by the build", async () => {
    const pkg = JSON.parse(await readFile(join(rootDir, "package.json"), "utf8")) as {
      exports: Record<string, { types: string; import: string }>;
    };
    const emitted = await Promise.all(
      Object.values(pkg.exports).flatMap((target) =>
        [target.types, target.import].map((file) =>
          readFile(join(outDir, relative("dist", file))).then(
            () => file,
            () => undefined,
          ),
        ),
      ),
    );
    expect(Object.keys(pkg.exports)).toEqual([".", "./fetch", "./fetchdts", "./openapi", "./rou3"]);
    expect(emitted).not.toContain(undefined);
  });
});

describe.each(["index.mjs", "fetch/index.mjs"])("%s", (entry) => {
  it("is emitted as an entry chunk", () => {
    expect(chunks.get(entry)?.isEntry).toBe(true);
  });

  it("never reaches the openapi entry", () => {
    const reached = closure(entry).map((chunk) => chunk.fileName);
    expect(reached).not.toContain("openapi/index.mjs");
  });

  it("bundles no module from src/openapi", () => {
    const modules = closure(entry).flatMap((chunk) => chunk.moduleIds);
    expect(modules.filter((id) => id.startsWith(openapiSrc))).toEqual([]);
  });
});

describe("rou3/index.mjs", () => {
  it("is emitted as an entry chunk", () => {
    expect(chunks.get("rou3/index.mjs")?.isEntry).toBe(true);
  });

  it("is the only entry bundling the rou3 fork", () => {
    const bundling = [...chunks.values()]
      .filter((chunk) => chunk.moduleIds.some((id) => id.startsWith(rou3Src)))
      .map((chunk) => chunk.fileName);
    expect(bundling).toEqual(["rou3/index.mjs"]);
  });

  it.each(["fetch/index.mjs", "openapi/index.mjs"])(
    "is imported by %s through its subpath",
    (entry) => {
      expect(closure(entry).flatMap((chunk) => chunk.imports)).toContain("h3-route-tools/rou3");
    },
  );
});

describe("fetch/index.mjs", () => {
  it("bundles only modules from src/fetch", () => {
    const modules = closure("fetch/index.mjs").flatMap((chunk) => chunk.moduleIds);
    expect(modules.filter((id) => id.startsWith(srcDir) && !id.startsWith(fetchSrc))).toEqual([]);
  });
});

/** Every declaration file statically imported from `entry` within the build, including itself. */
async function declarationClosure(entry: string): Promise<Map<string, string>> {
  const seen = new Map<string, string>();
  const visit = async (file: string) => {
    if (seen.has(file)) return;
    const source = await readFile(join(outDir, file), "utf8");
    seen.set(file, source);
    for (const [, specifier] of source.matchAll(/from "(\.{1,2}\/[^"]+)"/g)) {
      await visit(join(dirname(file), specifier!.replace(/\.mjs$/, ".d.mts")));
    }
  };
  await visit(entry);
  return seen;
}

describe("fetch/index.d.mts", () => {
  it("never refers to the optional fetchdts peer", async () => {
    const declarations = await declarationClosure("fetch/index.d.mts");
    const importing = [...declarations].filter(([, source]) => /["']fetchdts["']/.test(source));
    expect(importing.map(([file]) => file)).toEqual([]);
  });
});

describe("fetchdts/index.d.mts", () => {
  it("declares ToFetchdts from fetchdts", async () => {
    const source = await readFile(join(outDir, "fetchdts/index.d.mts"), "utf8");
    expect(source).toMatch(/from "fetchdts"/);
    expect(source).toMatch(/export (type )?\{[^}]*\bToFetchdts\b/);
  });
});

describe("index.mjs", () => {
  it("bundles no module from src/fetch", () => {
    const modules = closure("index.mjs").flatMap((chunk) => chunk.moduleIds);
    expect(modules.filter((id) => id.startsWith(fetchSrc))).toEqual([]);
  });
});
