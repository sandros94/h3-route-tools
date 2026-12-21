import { execFile } from "node:child_process";
import {
  access,
  constants,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { build } from "obuild";
import { dirname, join, normalize, relative } from "pathe";
import { rolldown } from "rolldown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import config from "../build.config.ts";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const srcDir = join(rootDir, "src") + "/";
const coreDir = join(srcDir, "core");
const openapiDir = join(coreDir, "openapi") + "/";
const fetchDir = join(coreDir, "fetch") + "/";
const nitroDir = join(srcDir, "nitro") + "/";
const nuxtDir = join(srcDir, "nuxt") + "/";
const internalDir = join(coreDir, "_internal") + "/";

/** The runtime files shipped unbundled, by their folder in the build. */
const RUNTIME_FILES = {
  "nitro/runtime": ["document", "jit", "prerender"],
  "nuxt/runtime/app": ["client", "schemas", "use-endpoint-fetch"],
};

const execFileAsync = promisify(execFile);

interface EmittedChunk {
  fileName: string;
  isEntry: boolean;
  imports: string[];
  dynamicImports: string[];
  moduleIds: string[];
}

interface PackageJSON {
  exports: Record<string, { types: string; import?: string }>;
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  bin: Record<string, string>;
}

let outDir: string;
const chunks = new Map<string, EmittedChunk>();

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
        rolldownConfig(rolldownOptions, context) {
          rolldownOptions.plugins = [
            rolldownOptions.plugins,
            {
              name: "test:capture-bundle",
              generateBundle(_options, bundle) {
                for (const output of Object.values(bundle)) {
                  if (output.type === "chunk" && output.fileName.endsWith(".mjs")) {
                    // module ids compared with the pathe dirs above
                    chunks.set(output.fileName, {
                      fileName: output.fileName,
                      isEntry: output.isEntry,
                      imports: output.imports,
                      dynamicImports: output.dynamicImports,
                      moduleIds: output.moduleIds.map((id) => normalize(id)),
                    });
                  }
                }
              },
            },
          ];
          return config.hooks?.rolldownConfig?.(rolldownOptions, context);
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
        for (const moduleId of chunk.moduleIds.filter((id) => id.startsWith(srcDir))) {
          owners.set(moduleId, [...(owners.get(moduleId) ?? []), chunk.fileName]);
        }
      }

      expect([...owners].filter(([, files]) => files.length > 1)).toEqual([]);
    });
  });

  describe("package exports", () => {
    it("point at files emitted by the build", async () => {
      const packageJSON = await readPackageJSON();

      const emittedFiles = await Promise.all(
        Object.values(packageJSON.exports).flatMap((target) =>
          Object.values(target).map((file) =>
            readFile(join(outDir, relative("dist", file))).then(
              () => file,
              () => undefined,
            ),
          ),
        ),
      );

      expect(Object.keys(packageJSON.exports)).toEqual([
        ".",
        "./internal",
        "./json-rpc",
        "./json-rpc/internal",
        "./fetch",
        "./fetch/internal",
        "./fetchdts",
        "./openapi",
        "./openapi/internal",
        "./nitro",
        "./nitro/internal",
        "./nitro/runtime/jit",
        "./nitro/runtime/prerender",
        "./nuxt",
        "./nuxt/internal",
        "./nuxt/runtime",
      ]);
      expect(packageJSON.exports["./nuxt/internal"]).toEqual({
        types: "./dist/nuxt/internal.d.mts",
      });
      expect(emittedFiles).not.toContain(undefined);
    });
  });

  describe.each([
    "core/index.mjs",
    "core/fetch/index.mjs",
    "core/json-rpc.mjs",
    "core/json-rpc/internal.mjs",
  ])("%s", (entry) => {
    it("is emitted as an entry chunk", () => {
      expect(chunks.get(entry)?.isEntry).toBe(true);
    });

    it("never reaches the openapi entry", () => {
      const reached = getReachableChunks(entry).map((chunk) => chunk.fileName);

      expect(reached).not.toContain("core/openapi/index.mjs");
    });

    it("bundles no module from src/core/openapi", () => {
      const modules = getReachableChunks(entry).flatMap((chunk) => chunk.moduleIds);

      expect(modules.filter((id) => id.startsWith(openapiDir))).toEqual([]);
    });
  });

  describe("core/internal.mjs", () => {
    it("exposes schema checks without loading h3 or a transport", async () => {
      const entry = "core/internal.mjs";
      expect(chunks.get(entry)?.isEntry).toBe(true);
      expect((await readPackageJSON()).exports["./internal"]?.import).toBe(`./dist/${entry}`);

      const reachable = getReachableChunks(entry);
      const imports = reachable.flatMap((chunk) => [...chunk.imports, ...chunk.dynamicImports]);
      expect(imports.filter((name) => !chunks.has(name))).toEqual([]);
    });
  });

  describe("core/fetch/index.mjs", () => {
    it("bundles only modules from src/core/fetch", () => {
      const modules = getReachableChunks("core/fetch/index.mjs").flatMap(
        (chunk) => chunk.moduleIds,
      );

      expect(modules.filter((id) => id.startsWith(srcDir) && !id.startsWith(fetchDir))).toEqual([]);
    });
  });

  describe("core/fetch/index.d.mts", () => {
    it("never refers to the optional fetchdts peer", async () => {
      const declarations = await readReachableDeclarations("core/fetch/index.d.mts");

      const importing = [...declarations].filter(([, source]) => /["']fetchdts["']/.test(source));

      expect(importing.map(([file]) => file)).toEqual([]);
    });
  });

  describe("core/fetchdts/index.d.mts", () => {
    it("declares ToFetchdts from fetchdts", async () => {
      const source = await readFile(join(outDir, "core/fetchdts/index.d.mts"), "utf8");

      expect(source).toMatch(/from "fetchdts"/);
      expect(source).toMatch(/export (type )?\{[^}]*\bToFetchdts\b/);
    });
  });

  describe("core/index.mjs", () => {
    it("bundles no module from src/core/fetch", () => {
      const modules = getReachableChunks("core/index.mjs").flatMap((chunk) => chunk.moduleIds);

      expect(modules.filter((id) => id.startsWith(fetchDir))).toEqual([]);
    });
  });

  describe.each([
    { entry: "nitro/index.mjs", own: nitroDir, imports: [] },
    { entry: "nuxt/index.mjs", own: nuxtDir, imports: ["h3-route-tools/nitro/internal"] },
    {
      entry: "cli.mjs",
      own: join(srcDir, "cli.ts"),
      imports: ["nitro/builder", "h3-route-tools/nitro/internal"],
    },
  ])("$entry", ({ entry, own, imports }) => {
    it("is emitted as an entry chunk reaching no other entry", () => {
      const entries = getReachableChunks(entry).filter((chunk) => chunk.isEntry);

      expect(chunks.get(entry)?.isEntry).toBe(true);
      expect(entries.map((chunk) => chunk.fileName)).toEqual([entry]);
    });

    it("bundles only its own modules and shared internals, the core imported through its subpaths", () => {
      const modules = getReachableChunks(entry).flatMap((chunk) => chunk.moduleIds);
      const foreign = modules.filter(
        (id) => id.startsWith(srcDir) && !id.startsWith(own) && !id.startsWith(internalDir),
      );
      const entryChunk = chunks.get(entry)!;
      const imported = [...entryChunk.imports, ...entryChunk.dynamicImports];

      expect(foreign).toEqual([]);
      expect(imported).toEqual(expect.arrayContaining(imports));
    });
  });

  describe.each(Object.entries(RUNTIME_FILES))("%s", (dir, names) => {
    it("ships each runtime file unbundled as .mjs with its .d.mts", async () => {
      const files = await readdir(join(outDir, dir));

      expect(files.sort()).toEqual(
        names.flatMap((name) => [`${name}.d.mts`, `${name}.mjs`]).sort(),
      );
    });
  });

  describe("nitro/runtime/document.mjs", () => {
    it("reads routes through rou3 itself", async () => {
      const source = await readFile(join(outDir, "nitro/runtime/document.mjs"), "utf8");

      expect(source).toMatch(/from "rou3"/);
      expect(source).toMatch(/from "h3-route-tools\/openapi"/);
    });
  });

  describe("defineOpenAPIConfig of nitro/index.mjs", () => {
    it("bundles into a server without code of the module running on import", async () => {
      const configPath = join(outDir, "openapi.config.mjs");
      await writeFile(
        configPath,
        `import { defineOpenAPIConfig } from "./nitro/index.mjs";\nexport default defineOpenAPIConfig({});\n`,
      );

      const bundle = await rolldown({ input: configPath, platform: "node", external: /^[^./]/ });
      const [chunk] = (await bundle.generate({ format: "esm" })).output;
      await bundle.close();

      expect(chunk.code).not.toMatch(/import\.meta|runtime\/|fileURLToPath/);
    });
  });

  describe("built module code", () => {
    it("refers to no .ts file", async () => {
      const leaking = [...(await readModuleCode())].filter(([, source]) =>
        /["'`]\.{1,2}\/[^"'`\n]*\.ts["'`]|\/src\//.test(source),
      );

      expect(leaking.map(([file]) => file)).toEqual([]);
    });

    it("imports no package outside its dependencies, peers and own subpaths", async () => {
      const packageJSON = await readPackageJSON();
      const allowedPackages = new Set([
        ...Object.keys(packageJSON.dependencies),
        ...Object.keys(packageJSON.peerDependencies),
        "h3-route-tools",
      ]);
      // nitro and nuxt resolve these in the app that runs the generated or runtime code
      const isHostPackage = (name: string) =>
        ["nitro", "nuxt", "vue"].includes(name) || name.startsWith("@nuxt/");
      const files = new Map([...(await readModuleCode()), ...(await readDeclarations())]);

      const importedPackages = [...files].flatMap(([file, source]) =>
        [...source.matchAll(/\b(?:from\s+|import\s+|import\s*\(\s*)"([^".#][^"]*)"/g)]
          .map(([, specifier]) => specifier!)
          .filter((specifier) => !specifier.startsWith("node:"))
          .map((specifier) => {
            const [scope, name] = specifier.split("/");
            return { file, name: specifier.startsWith("@") ? `${scope}/${name}` : scope! };
          }),
      );

      expect(
        importedPackages.filter(({ name }) => !allowedPackages.has(name) && !isHostPackage(name)),
      ).toEqual([]);
    });
  });

  describe("the h3-route-tools bin", () => {
    // the build dir installed with the package's dependencies, outside the repo where `nitro` does not resolve
    beforeAll(async () => {
      const { dependencies } = await readPackageJSON();

      for (const name of Object.keys(dependencies)) {
        const target = join(outDir, "node_modules", name);
        await mkdir(dirname(target), { recursive: true });
        await symlink(join(rootDir, "node_modules", name), target, "junction");
      }
    });

    it("is cli.mjs, an executable node script", async () => {
      const { bin } = await readPackageJSON();
      const cliPath = join(outDir, "cli.mjs");

      expect(bin).toEqual({ "h3-route-tools": "./dist/cli.mjs" });
      await access(cliPath, constants.X_OK);
      expect(await readFile(cliPath, "utf8")).toMatch(/^#!\/usr\/bin\/env node\n/);
      expect(await readdir(outDir)).not.toContain("cli.d.mts");
    });

    it.each(["--help", "-h"])("prints the usage and exits 0 on %s", async (flag) => {
      const { stdout, stderr } = await execFileAsync(process.execPath, [
        join(outDir, "cli.mjs"),
        flag,
      ]);

      expect(stdout).toBe("Usage: h3-route-tools nitro prepare [dir]\n");
      expect(stderr).toBe("");
    });

    it("fails with a readable message where nitro is not installed", async () => {
      const run = execFileAsync(process.execPath, [join(outDir, "cli.mjs"), "nitro", "prepare"]);

      await expect(run).rejects.toMatchObject({
        code: 1,
        stdout: "",
        stderr: "h3-route-tools nitro prepare needs the `nitro` package: install it\n",
      });
    });

    it.each([[[]], [["nitro"]], [["nitro", "build"]], [["prepare"]]])(
      "prints the usage and fails on %j",
      async (args) => {
        const run = execFileAsync(process.execPath, [join(outDir, "cli.mjs"), ...args]);

        await expect(run).rejects.toMatchObject({
          code: 1,
          stdout: "",
          stderr: "Usage: h3-route-tools nitro prepare [dir]\n",
        });
      },
    );
  });
});

/** Every chunk statically or dynamically reachable from `entry`, including itself. */
function getReachableChunks(entry: string): EmittedChunk[] {
  const seen = new Map<string, EmittedChunk>();
  const visit = (fileName: string) => {
    const chunk = chunks.get(fileName);
    if (!chunk || seen.has(fileName)) return;

    seen.set(fileName, chunk);
    for (const importedFile of [...chunk.imports, ...chunk.dynamicImports]) visit(importedFile);
  };

  visit(entry);

  return [...seen.values()];
}

/** Every declaration file statically imported from `entry` within the build, including itself. */
async function readReachableDeclarations(entry: string): Promise<Map<string, string>> {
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

/** The built module code: every chunk of the bundles, and the runtime files. */
async function readModuleCode(): Promise<Map<string, string>> {
  const files = [
    ...chunks.keys(),
    ...Object.entries(RUNTIME_FILES).flatMap(([dir, names]) =>
      names.map((name) => `${dir}/${name}.mjs`),
    ),
  ];
  return readOutFiles(files);
}

/** Every declaration file of the build. */
async function readDeclarations(): Promise<Map<string, string>> {
  const files = await readdir(outDir, { recursive: true });
  return readOutFiles(
    files.filter((file) => file.endsWith(".d.mts") && !file.startsWith("node_modules")),
  );
}

async function readOutFiles(files: readonly string[]): Promise<Map<string, string>> {
  return new Map(
    await Promise.all(
      files.map(async (file) => [file, await readFile(join(outDir, file), "utf8")] as const),
    ),
  );
}

async function readPackageJSON(): Promise<PackageJSON> {
  return JSON.parse(await readFile(join(rootDir, "package.json"), "utf8")) as PackageJSON;
}
