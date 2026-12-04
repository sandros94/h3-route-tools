import { relative } from "node:path";

import { describe, expect, it } from "vitest";

import { createSchemaMacro } from "../../../src/nuxt/schemas/macro.ts";
import type { RouteSchemas } from "../../../src/nuxt/schemas/macro.ts";

const RUNTIME_IMPORT = `import { getEndpointSchemas } from "h3-route-tools/nuxt/runtime";\n`;
const NAMESPACE_IMPORT = `import * as runtime from "h3-route-tools/nuxt/runtime";\n`;

const routes: Record<string, RouteSchemas> = {
  "/api/x": { module: "#build/route-tools/schemas/routes/abc", unread: {}, serverOnly: [] },
  "/api/u": {
    module: "#build/route-tools/schemas/routes/def",
    unread: { ALL: "server/api/u.ts: `method` is not a string literal or a list of them" },
    serverOnly: [],
  },
  "/api/s": {
    module: "#build/route-tools/schemas/routes/ghi",
    unread: {},
    serverOnly: [{ name: "isTaken", where: "server/api/s.ts:4:20" }],
  },
};

describe("createSchemaMacro", () => {
  const { plugin, transform } = createMacro();
  const { transform: transformImported } = createMacro({ autoImported: [] });

  it("transforms before the other plugins only the modules holding the name, virtual ones aside", () => {
    expect(plugin).toMatchObject({
      name: "h3-route-tools:endpoint-schema",
      enforce: "pre",
      transform: {
        filter: {
          id: { exclude: /^\0/ },
          code: { include: ["getEndpointSchemas", "useEndpointSchemas"] },
        },
      },
    });
  });

  it("rewrites a call with a string literal to an import of its route's module, with its source map", () => {
    const id = "/app/composables/x.ts";

    const code = transform(
      `import { getEndpointSchemas } from "/pkg/runtime/app/schemas";\nconst { POST } = getEndpointSchemas("/api/x");`,
    );
    const output = plugin.transform.handler.call({}, `getEndpointSchemas(\`/api/x\`);`, id) as {
      code: string;
      map: { sources: string[] };
    };

    expect(code).toContain('import __routeSchemas0 from "#build/route-tools/schemas/routes/abc";');
    expect(code).toContain("const { POST } = __routeSchemas0;");
    expect(output.code).toBe(
      'import __routeSchemas0 from "#build/route-tools/schemas/routes/abc";\n__routeSchemas0;',
    );
    expect(output.map.sources).toEqual([id]);
  });

  it("rewrites the auto-imported name, unbound or from #imports, and a namespace import's", () => {
    const call = "const schemas = __routeSchemas0;";

    expect(transform(`const schemas = getEndpointSchemas("/api/x");`)).toContain(call);
    expect(
      transform(
        `import { getEndpointSchemas } from "#imports";\nconst schemas = getEndpointSchemas("/api/x");`,
      ),
    ).toContain(call);
    expect(
      transform(`${NAMESPACE_IMPORT}const schemas = runtime.getEndpointSchemas("/api/x");`),
    ).toContain(call);
  });

  it("rewrites the deprecated name, imported or auto-imported", () => {
    const { transform: transformDeprecated } = createMacro({
      autoImported: ["useEndpointSchemas"],
    });
    const call = "const schemas = __routeSchemas0;";

    expect(
      transformImported(
        `import { useEndpointSchemas } from "h3-route-tools/nuxt/runtime";\nconst schemas = useEndpointSchemas("/api/x");`,
      ),
    ).toContain(call);
    expect(transformDeprecated(`const schemas = useEndpointSchemas("/api/x");`)).toContain(call);
    expect(transformDeprecated(`getEndpointSchemas("/api/x");`)).toBeUndefined();
  });

  it("rewrites the runtime file imported with any script extension or Vite's /@fs prefix", () => {
    const call = "const schemas = __routeSchemas0;";

    expect(
      transform(
        `import { getEndpointSchemas } from "/@fs/pkg/runtime/app/schemas.ts";\nconst schemas = getEndpointSchemas("/api/x");`,
      ),
    ).toContain(call);
    expect(
      transformImported(
        `import { getEndpointSchemas } from "/pkg/runtime/app/schemas.mjs";\nconst schemas = getEndpointSchemas("/api/x");`,
      ),
    ).toContain(call);
  });

  it("leaves alone the same name imported from another module", () => {
    expect(
      transform(
        `import { getEndpointSchemas } from "~/composables/schemas";\ngetEndpointSchemas("/api/x");`,
      ),
    ).toBeUndefined();
  });

  describe("without the auto-import", () => {
    it("rewrites only a value import of the function from the runtime", () => {
      expect(transformImported(`${RUNTIME_IMPORT}getEndpointSchemas("/api/x");`)).toContain(
        "\n__routeSchemas0;",
      );

      for (const code of [
        `import { getEndpointSchemas } from "#imports";\ngetEndpointSchemas("/api/x");`,
        `import type { getEndpointSchemas } from "h3-route-tools/nuxt/runtime";\ngetEndpointSchemas("/api/x");`,
        `import { type getEndpointSchemas } from "h3-route-tools/nuxt/runtime";\ngetEndpointSchemas("/api/x");`,
        `import { useEndpointFetch } from "h3-route-tools/nuxt/runtime";\nuseEndpointFetch("/api/x");`,
        `getEndpointSchemas("/api/x");`,
      ]) {
        expect(transformImported(code)).toBeUndefined();
      }
    });

    it("leaves a call in the template of a file not importing it alone", () => {
      expect(
        transformImported(renderSfc("", '{{ getEndpointSchemas("/api/x") }}'), "/app/pages/x.vue"),
      ).toBeUndefined();
    });
  });

  it("reads a namespace import's function under a literal key, and fails the build for any other way to reach it", () => {
    expect(
      transform(`${NAMESPACE_IMPORT}const s = runtime["getEndpointSchemas"]("/api/x");`),
    ).toContain("const s = __routeSchemas0;");
    expect(transform(`${NAMESPACE_IMPORT}runtime.useEndpointFetch("/api/x");`)).toBeUndefined();

    for (const use of ["runtime[key]", "f(runtime)", "const { getEndpointSchemas: u } = runtime"]) {
      // Before the bare use of the next line
      expect(() => transform(`${NAMESPACE_IMPORT}${use};\ngetEndpointSchemas;`)).toThrow(
        /call it directly, with the path as a string literal \(at composables\/x\.ts:2:\d+\)/,
      );
    }
  });

  it("leaves a use in a type or an ambient module alone", () => {
    expect(
      transform(
        `${RUNTIME_IMPORT}type Polls = ReturnType<typeof getEndpointSchemas<"/api/x">>;\nlet s: typeof getEndpointSchemas;\nconst t = s as typeof getEndpointSchemas;`,
      ),
    ).toBeUndefined();
    expect(
      transform(`declare module "#app" {\n  export { getEndpointSchemas };\n}`),
    ).toBeUndefined();
  });

  it("fails the build for code using it that it cannot parse", () => {
    // As Nuxt finds the `<script>` blocks, a `>` in an attribute cuts the tag short
    const sfc = `<script setup lang="ts" generic="T extends Record<string, unknown>">\nconst s = getEndpointSchemas("/api/x");\n</script>\n`;
    const broken = `<script lang="ts">\nconst a = ;\n</script>\n<script setup lang="ts">\ngetEndpointSchemas("/api/x");\n</script>\n`;

    expect(() => transform(`${RUNTIME_IMPORT}const a = ;\ngetEndpointSchemas("/api/x");`)).toThrow(
      "getEndpointSchemas: the code calling it could not be read: Unexpected token (at composables/x.ts:2:11)",
    );
    expect(() => transform(sfc, "/app/pages/x.vue")).toThrow(
      "getEndpointSchemas: the code calling it could not be read",
    );
    expect(() => transform(broken, "/app/pages/x.vue")).toThrow(
      "getEndpointSchemas: the code calling it could not be read: Unexpected token (at pages/x.vue:2:11)",
    );
  });

  it("leaves alone a .vue file it cannot parse whose scripts do not use it", () => {
    const sfc = `<script setup lang="ts">\nconst a = ;\n</script>\n\n<template><code>getEndpointSchemas</code></template>\n`;

    expect(transform(sfc, "/app/pages/x.vue")).toBeUndefined();
  });

  it("reads the language of a module by its extension, and leaves other files alone", () => {
    const typed = `const a: number = 1;\ngetEndpointSchemas("/api/x");`;

    expect(transform(typed, "/app/composables/x.mts")).toContain("\n__routeSchemas0;");
    expect(
      transform(`const a = <b>{getEndpointSchemas("/api/x").POST}</b>;`, "/app/x.jsx"),
    ).toContain("<b>{__routeSchemas0.POST}</b>");
    expect(
      transform(`const a: JSX.Element = <b>{getEndpointSchemas("/api/x").POST}</b>;`, "/app/x.tsx"),
    ).toContain("<b>{__routeSchemas0.POST}</b>");
    expect(() => transform(typed, "/app/composables/x.mjs")).toThrow(
      "getEndpointSchemas: the code calling it could not be read",
    );
    expect(transform(typed, "/app/notes/x.ts.txt")).toBeUndefined();
  });

  it("imports each route's module once", () => {
    const code = transform(
      `${RUNTIME_IMPORT}const a = getEndpointSchemas("/api/x");\nconst b = getEndpointSchemas("/api/x");`,
    )!;

    expect(code.match(/import __routeSchemas/g)).toHaveLength(1);
    expect(code).toContain("const b = __routeSchemas0;");
  });

  it("leaves a shadowing local alone", () => {
    const code = transform(
      `import { getEndpointSchemas as schemasOf } from "h3-route-tools/nuxt/runtime";\nfunction f(schemasOf) { return schemasOf("/api/x"); }\nschemasOf("/api/x");`,
    );

    expect(
      transform(`const getEndpointSchemas = () => 1;\ngetEndpointSchemas("/api/x");`),
    ).toBeUndefined();
    expect(code).toContain('return schemasOf("/api/x");');
    expect(code).toContain("\n__routeSchemas0;");
  });

  it("leaves a re-export alone, rewriting a call in an exported declaration", () => {
    expect(
      transform(`export { getEndpointSchemas } from "/pkg/runtime/app/schemas";`),
    ).toBeUndefined();
    expect(
      transform(`export * as getEndpointSchemas from "/pkg/runtime/app/schemas";`),
    ).toBeUndefined();
    expect(
      transform(`${RUNTIME_IMPORT}export const schemas = getEndpointSchemas("/api/x");`),
    ).toContain("export const schemas = __routeSchemas0;");
  });

  it("imports after a directive prologue, at the very start otherwise", () => {
    expect(transform(`"use strict";\n${RUNTIME_IMPORT}getEndpointSchemas("/api/x");`)).toMatch(
      /^"use strict";\nimport __routeSchemas0/,
    );
    expect(transform(`track();\ngetEndpointSchemas("/api/x");`)).toMatch(
      /^import __routeSchemas0 from "#build\/route-tools\/schemas\/routes\/abc";\ntrack\(\);/,
    );
  });

  it("fails the build for any other use, a non-literal or extra argument, an unknown route", () => {
    const fails = (code: string, message: string) =>
      expect(() => transform(`${RUNTIME_IMPORT}${code}`)).toThrow(message);
    const literal = "getEndpointSchemas: pass the path as a string literal";

    fails("const get = getEndpointSchemas;", "getEndpointSchemas: call it directly");
    fails('_unref(getEndpointSchemas)("/api/x");', "getEndpointSchemas: call it directly");
    fails("getEndpointSchemas(path);", literal);
    fails('getEndpointSchemas("/api/x", "post");', literal);
    fails("getEndpointSchemas(42);", literal);
    fails("getEndpointSchemas();", literal);
    fails("getEndpointSchemas(`/api/${id}`);", literal);
    fails('getEndpointSchemas("/api/nope");', "getEndpointSchemas: no route serves '/api/nope'");
  });

  it("fails the build for a path an unread record may serve, naming the record and why", () => {
    expect(() => transform(`${RUNTIME_IMPORT}getEndpointSchemas("/api/admin/users");`)).toThrow(
      "getEndpointSchemas: '/api/admin/users' may be served by the record mounted at '/api/admin', whose paths could not be read: server/admin.ts: the record is not an object literal (at composables/x.ts:2:1)",
    );
  });

  it("suggests the route pattern for a filled path", () => {
    expect(() => transform(`${RUNTIME_IMPORT}getEndpointSchemas("/api/items/42");`)).toThrow(
      "getEndpointSchemas: no route is declared as '/api/items/42'. Pass the route's pattern: '/api/items/:id' (at composables/x.ts:2:1)",
    );
  });

  it("warns at the call of a route with an operation whose endpoint could not be read", () => {
    const { transform: transformWarning, warnings } = createMacro();

    const code = transformWarning(
      `${RUNTIME_IMPORT}const { ALL } = getEndpointSchemas("/api/u");\ngetEndpointSchemas("/api/x");`,
    );

    expect(code).toContain("const { ALL } = __routeSchemas0;");
    expect(warnings).toEqual([
      "getEndpointSchemas: the endpoint serving ALL '/api/u' could not be read, so ALL has no schemas: server/api/u.ts: `method` is not a string literal or a list of them (at composables/x.ts:2:17)",
    ]);
  });

  it("warns at the call of a route whose file uses a name only the server auto-imports", () => {
    const { transform: transformWarning, warnings } = createMacro();

    transformWarning(`${RUNTIME_IMPORT}getEndpointSchemas("/api/x");`);

    expect(warnings).toEqual([]);

    transformWarning(`${RUNTIME_IMPORT}const { POST } = getEndpointSchemas("/api/s");`);

    expect(warnings).toEqual([
      "getEndpointSchemas: `isTaken`, used in server/api/s.ts:4:20, is a server auto-import the app does not have, so this page fails to load the schemas of '/api/s'. If you need it in both the app and the server, move it to `shared/utils/` (at composables/x.ts:2:18)",
    ]);
  });

  it("warns once per version of a file, which webpack passes once per block", () => {
    const { transform: transformWarning, warnings } = createMacro();
    const sfc =
      '<script setup lang="ts">\nconst { ALL } = getEndpointSchemas("/api/u");\n</script>\n';

    transformWarning(sfc, "/app/pages/u.vue");
    transformWarning(sfc, "/app/pages/u.vue?vue&type=script&setup=true&lang.ts");

    expect(warnings).toHaveLength(1);

    transformWarning(`${sfc}\n`, "/app/pages/u.vue");

    expect(warnings).toHaveLength(2);
  });

  describe("in a .vue file", () => {
    it("rewrites the script blocks as written, which share its module scope", () => {
      const sfc = [
        '<script lang="ts">',
        'import { getEndpointSchemas as schemasOf } from "h3-route-tools/nuxt/runtime";',
        "</script>",
        "",
        '<script setup lang="ts">',
        'const { POST } = schemasOf("/api/x");',
        "const count: number = 1;",
        "</script>",
        "",
        "<template><p>{{ count }}</p></template>",
      ].join("\n");

      const code = transform(sfc, "/app/pages/x.vue")!;

      expect(code).toContain(
        '<script setup lang="ts">\nimport __routeSchemas0 from "#build/route-tools/schemas/routes/abc";\n',
      );
      expect(code).toContain("const { POST } = __routeSchemas0;");
      // Vite's compiled script module, whose source the `.vue` file gave
      expect(
        transform(
          'const { POST } = getEndpointSchemas("/api/x");',
          "/app/pages/x.vue?vue&type=script&setup=true&lang.ts",
        ),
      ).toBeUndefined();
    });

    it("imports at the start of the first block using it", () => {
      const sfc = [
        '<script lang="ts">',
        'export const shared = getEndpointSchemas("/api/x");',
        "</script>",
        "",
        '<script setup lang="ts">',
        'const own = getEndpointSchemas("/api/x");',
        "</script>",
      ].join("\n");

      const code = transform(sfc, "/app/pages/x.vue")!;

      expect(code).toBe(
        [
          '<script lang="ts">',
          'import __routeSchemas0 from "#build/route-tools/schemas/routes/abc";',
          "",
          "export const shared = __routeSchemas0;",
          "</script>",
          "",
          '<script setup lang="ts">',
          "const own = __routeSchemas0;",
          "</script>",
        ].join("\n"),
      );
    });

    it("reads the language of each block by its lang attribute, JavaScript without one", () => {
      expect(
        transform(
          `<script setup lang=ts>\nconst a: number = 1;\ngetEndpointSchemas("/api/x");\n</script >\n`,
          "/app/pages/x.vue",
        ),
      ).toContain("\n__routeSchemas0;\n</script >");
      expect(
        transform(
          `<script setup lang = "TS">\nconst a: number = 1;\ngetEndpointSchemas("/api/x");\n</script>\n`,
          "/app/pages/x.vue",
        ),
      ).toContain("\n__routeSchemas0;\n</script>");
      expect(
        transform(`<script setup>getEndpointSchemas("/api/x");</script>\n`, "/app/pages/x.vue"),
      ).toContain("__routeSchemas0;</script>");
      expect(() =>
        transform(
          `<script setup>\nconst a: number = 1;\ngetEndpointSchemas("/api/x");\n</script>\n`,
          "/app/pages/x.vue",
        ),
      ).toThrow("getEndpointSchemas: the code calling it could not be read");
    });

    it("leaves alone a name another block declares, in the template too", () => {
      for (const declaration of [
        "export function getEndpointSchemas(path: string) { return path; }",
        "export const getEndpointSchemas = (path: string) => path;",
        "const getEndpointSchemas = (path: string) => path;",
      ]) {
        const sfc = `<script lang="ts">\n${declaration}\n</script>\n\n${renderSfc('getEndpointSchemas("/api/x");', '{{ getEndpointSchemas("/api/x") }}')}`;

        expect(transform(sfc, "/app/pages/x.vue")).toBeUndefined();
      }
    });

    it("locates a call at its line in the .vue file", () => {
      expect(() =>
        transform(renderSfc('getEndpointSchemas("/api/nope");'), "/app/pages/x.vue"),
      ).toThrow("no route serves '/api/nope' (at pages/x.vue:3:1)");
      expect(() => transform(renderSfc("getEndpointSchemas(path);"), "/app/pages/x.vue")).toThrow(
        "pass the path as a string literal, which the module reads at build time (at pages/x.vue:3:1)",
      );
    });

    it("refuses a call in the template, of the function or through a namespace import", () => {
      const inTemplate = "getEndpointSchemas: call it in a `<script>` block, not in the template";

      expect(() =>
        transform(renderSfc("", '{{ getEndpointSchemas("/api/x") }}'), "/app/pages/x.vue"),
      ).toThrow(`${inTemplate} (at pages/x.vue:6:24)`);
      // A comment before the call keeps its location
      expect(() =>
        transform(
          renderSfc("", '<!-- c -->{{ getEndpointSchemas("/api/x") }}'),
          "/app/pages/x.vue",
        ),
      ).toThrow(`${inTemplate} (at pages/x.vue:6:34)`);

      for (const [script, call] of [
        [NAMESPACE_IMPORT, 'runtime.getEndpointSchemas("/api/x")'],
        [NAMESPACE_IMPORT, "runtime['getEndpointSchemas'](\"/api/x\")"],
        [
          RUNTIME_IMPORT.replace("getEndpointSchemas", "getEndpointSchemas as $schemas"),
          '$schemas("/api/x")',
        ],
      ] as const) {
        expect(() =>
          transformImported(renderSfc(script.trim(), `{{ ${call} }}`), "/app/pages/x.vue"),
        ).toThrow(`${inTemplate} (at pages/x.vue:6:24)`);
      }
    });

    it("leaves a mention that is no call alone, or a call in an HTML comment", () => {
      for (const template of [
        "<code>getEndpointSchemas</code>",
        '<!-- getEndpointSchemas("/api/x") -->',
      ]) {
        expect(transform(renderSfc("", template), "/app/pages/x.vue")).toBeUndefined();
      }
    });
  });
});

/** The macro over `routes`, naming files relative to `/app`: its Vite plugin, its `transform` and the warnings it reports. */
function createMacro({
  autoImported = ["getEndpointSchemas"],
}: { autoImported?: readonly string[] } = {}) {
  const warnings: string[] = [];
  const plugin = createSchemaMacro({
    runtime: "/pkg/runtime/app/schemas.mjs",
    autoImported,
    name: (file, position) => `${relative("/app", file)}:${position.line}:${position.column}`,
    route: (path) => routes[path],
    pattern: (path) => (/^\/api\/items\/[^/]+$/.test(path) ? "/api/items/:id" : undefined),
    record: (path) =>
      path.startsWith("/api/admin/")
        ? { mount: "/api/admin", reason: "server/admin.ts: the record is not an object literal" }
        : undefined,
    warn: (message) => warnings.push(message),
  }).raw(undefined, { framework: "vite", versions: {} }) as {
    name: string;
    transform: { handler: (this: unknown, code: string, id: string) => unknown };
  };
  // The code it returns, `undefined` when it leaves the module alone
  const transform = (code: string, id = "/app/composables/x.ts") =>
    (plugin.transform.handler.call({}, code, id) as { code: string } | undefined)?.code;
  return { plugin, transform, warnings };
}

/** A `.vue` file whose `<script setup>` holds `call` on its third line, `template` closing its template. */
function renderSfc(call: string, template = ""): string {
  return `<script setup lang="ts">\nconst a: number = 1;\n${call}\n</script>\n\n<template><p>{{ a }}${template}</p></template>\n`;
}
