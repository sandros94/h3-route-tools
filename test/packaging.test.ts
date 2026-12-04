import { execFile } from "node:child_process";
import { access, constants, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { build } from "obuild";
import { rolldown } from "rolldown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import config from "../build.config.ts";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const srcDir = join(rootDir, "src") + sep;
const openapiSrc = join(srcDir, "openapi") + sep;
const fetchSrc = join(srcDir, "fetch") + sep;
const nitroSrc = join(srcDir, "nitro") + sep;
const nuxtSrc = join(srcDir, "nuxt") + sep;
const internalSrc = join(srcDir, "_internal") + sep;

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

describe("the package", () => {
  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), "h3-route-tools-packaging-"));
    await build({
      ...config,
      cwd: rootDir,
      entries: config.entries?.map((entry) =>
        typeof entry === "string"
          ? entry
          : { ...entry, outDir: join(outDir, relative("dist", entry.outDir ?? "dist")) },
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

  describe("the build", () => {
    it("emits each source module in one chunk only", () => {
      const owners = new Map<string, string[]>();
      for (const chunk of chunks.values()) {
        for (const id of chunk.moduleIds.filter((id) => id.startsWith(srcDir))) {
          owners.set(id, [...(owners.get(id) ?? []), chunk.fileName]);
        }
      }
      expect([...owners].filter(([, files]) => files.length > 1)).toEqual([]);
    });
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
      expect(Object.keys(pkg.exports)).toEqual([
        ".",
        "./fetch",
        "./fetchdts",
        "./openapi",
        "./nitro",
        "./nuxt",
        "./nuxt/runtime",
      ]);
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

  describe.each([
    { entry: "nitro/index.mjs", own: nitroSrc, imports: [] },
    { entry: "nuxt/index.mjs", own: nuxtSrc, imports: ["h3-route-tools/nitro"] },
    {
      entry: "cli.mjs",
      own: join(srcDir, "cli.ts"),
      imports: ["nitro/builder", "h3-route-tools/nitro"],
    },
  ])("$entry", ({ entry, own, imports }) => {
    it("is emitted as an entry chunk reaching no other entry", () => {
      expect(chunks.get(entry)?.isEntry).toBe(true);
      const entries = closure(entry).filter((chunk) => chunk.isEntry);
      expect(entries.map((chunk) => chunk.fileName)).toEqual([entry]);
    });

    it("bundles only its own modules and shared internals, the core imported through its subpaths", () => {
      const modules = closure(entry).flatMap((chunk) => chunk.moduleIds);
      const foreign = modules.filter(
        (id) => id.startsWith(srcDir) && !id.startsWith(own) && !id.startsWith(internalSrc),
      );
      expect(foreign).toEqual([]);
      const imported = [...chunks.get(entry)!.imports, ...chunks.get(entry)!.dynamicImports];
      expect(imported).toEqual(expect.arrayContaining(imports));
    });
  });

  const RUNTIME = {
    "nitro/runtime": ["document", "jit", "prerender"],
    "nuxt/runtime/app": ["client", "endpoint-use-fetch", "schemas", "use-endpoint-fetch"],
  };

  describe.each(Object.entries(RUNTIME))("%s", (dir, names) => {
    it("ships each runtime file unbundled as .mjs with its .d.mts", async () => {
      const files = await readdir(join(outDir, dir));
      expect(files.sort()).toEqual(
        names.flatMap((name) => [`${name}.d.mts`, `${name}.mjs`]).sort(),
      );
    });
  });

  /** The built module code: the module and CLI entries with the chunks they reach, and the runtime files. */
  async function moduleCode(): Promise<Map<string, string>> {
    const entries = ["nitro/index.mjs", "nuxt/index.mjs", "cli.mjs"];
    const files = [
      ...new Set(entries.flatMap((entry) => closure(entry).map((chunk) => chunk.fileName))),
      ...Object.entries(RUNTIME).flatMap(([dir, names]) =>
        names.map((name) => `${dir}/${name}.mjs`),
      ),
    ];
    return new Map(
      await Promise.all(
        files.map(async (file) => [file, await readFile(join(outDir, file), "utf8")] as const),
      ),
    );
  }

  describe("nitro/runtime/document.mjs", () => {
    it("reads routes through rou3 itself", async () => {
      const source = await readFile(join(outDir, "nitro/runtime/document.mjs"), "utf8");
      expect(source).toMatch(/from "rou3"/);
      expect(source).toMatch(/from "h3-route-tools\/openapi"/);
    });
  });

  describe("defineOpenAPIConfig of nitro/index.mjs", () => {
    it("bundles into a server without code of the module running on import", async () => {
      const input = join(outDir, "openapi.config.mjs");
      await writeFile(
        input,
        `import { defineOpenAPIConfig } from "./nitro/index.mjs";\nexport default defineOpenAPIConfig({});\n`,
      );
      const bundle = await rolldown({ input, platform: "node", external: /^[^./]/ });
      const [chunk] = (await bundle.generate({ format: "esm" })).output;
      await bundle.close();
      expect(chunk.code).not.toMatch(/import\.meta|runtime\/|fileURLToPath/);
    });
  });

  describe("built module code", () => {
    it("refers to no .ts file", async () => {
      const leaking = [...(await moduleCode())].filter(([, source]) =>
        /["'`]\.{1,2}\/[^"'`\n]*\.ts["'`]|\/src\//.test(source),
      );
      expect(leaking.map(([file]) => file)).toEqual([]);
    });

    it("imports no package outside its dependencies, peers and own subpaths", async () => {
      const pkg = JSON.parse(await readFile(join(rootDir, "package.json"), "utf8")) as {
        dependencies: Record<string, string>;
        peerDependencies: Record<string, string>;
      };
      const allowed = new Set([
        ...Object.keys(pkg.dependencies),
        ...Object.keys(pkg.peerDependencies),
        "h3-route-tools",
      ]);
      const packages = [...(await moduleCode())].flatMap(([file, source]) =>
        [...source.matchAll(/\b(?:from\s+|import\s+|import\s*\(\s*)"([^".#][^"]*)"/g)]
          .map(([, specifier]) => specifier!)
          .filter((specifier) => !specifier.startsWith("node:"))
          .map((specifier) => {
            const [scope, name] = specifier.split("/");
            return { file, name: specifier.startsWith("@") ? `${scope}/${name}` : scope! };
          }),
      );
      // nitro and nuxt resolve these in the app that runs the generated or runtime code
      const host = new Set(["nitro", "nuxt", "vue"]);
      expect(packages.filter(({ name }) => !allowed.has(name) && !host.has(name))).toEqual([]);
    });
  });

  const exec = promisify(execFile);

  describe("the h3-route-tools bin", () => {
    it("is cli.mjs, an executable node script", async () => {
      const pkg = JSON.parse(await readFile(join(rootDir, "package.json"), "utf8")) as {
        bin: Record<string, string>;
      };
      expect(pkg.bin).toEqual({ "h3-route-tools": "./dist/cli.mjs" });
      const cli = join(outDir, "cli.mjs");
      await access(cli, constants.X_OK);
      expect(await readFile(cli, "utf8")).toMatch(/^#!\/usr\/bin\/env node\n/);
      expect(await readdir(outDir)).not.toContain("cli.d.mts");
    });

    it.each(["--help", "-h"])("prints the usage and exits 0 on %s", async (flag) => {
      const { stdout, stderr } = await exec(process.execPath, [join(outDir, "cli.mjs"), flag]);
      expect(stdout).toBe("Usage: h3-route-tools nitro prepare [dir]\n");
      expect(stderr).toBe("");
    });

    it("fails with a readable message where nitro is not installed", async () => {
      // the build dir is outside the repo, where `nitro` does not resolve
      const run = exec(process.execPath, [join(outDir, "cli.mjs"), "nitro", "prepare"]);
      await expect(run).rejects.toMatchObject({
        code: 1,
        stdout: "",
        stderr: "h3-route-tools nitro prepare needs the `nitro` package: install it\n",
      });
    });

    it.each([[[]], [["nitro"]], [["nitro", "build"]], [["prepare"]]])(
      "prints the usage and fails on %j",
      async (args) => {
        const run = exec(process.execPath, [join(outDir, "cli.mjs"), ...args]);
        await expect(run).rejects.toMatchObject({
          code: 1,
          stdout: "",
          stderr: "Usage: h3-route-tools nitro prepare [dir]\n",
        });
      },
    );
  });
});
