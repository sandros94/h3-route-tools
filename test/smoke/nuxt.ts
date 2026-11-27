/*
 * Smoke-tests the route-tools Nuxt module in the Nuxt app of the current directory, through the
 * Nuxt CLI. Run it from a playground: `node ../../test/smoke/nuxt.ts [options]`.
 *
 *   --expect <path>     an OpenAPI path every served document must hold (repeatable)
 *   --tag <name>        a tag every served document must declare (repeatable)
 *   --info <key=value>  an `info` field every served document must hold (repeatable)
 *   --api <dir>         the server dir the smoke routes are written to, `server/api` by default
 *   --ssr <page>        a page rendering `/api/me` as `<via>-session` and `<via>-network`, through
 *                       `useEndpointFetch` (`composable`), `useRequestEndpointFetch` (`request`) and
 *                       `$endpointFetch` (`global`)
 *   --params <page>     a page of `app/pages` taking the `value` query as the param of two
 *                       `useEndpointFetch` call sites, rendering their data as `value` and `twin`, the
 *                       `$f` keys of the payload as `keys`, its client requests as `requests` and
 *                       `hydrated` once mounted, and setting the param to the `next` query after
 *                       mounting
 *   --values <a,b>      two param values the params page answers
 *   --probe <path>      a route every built server must answer with a 2xx (repeatable)
 *   --skip <checks>     checks to skip, comma-separated
 *
 * The app's Nuxt config reads ROUTE_TOOLS_OPENAPI_MODE, ROUTE_TOOLS_BROKEN (registering
 * `conflictingHandlers` of `test/smoke/fixtures` as nitro handlers) and
 * ROUTE_TOOLS_AUTO_IMPORTS (the comma-separated `autoImports`). CHROMIUM names a
 * Chromium binary hydrating the params page, the hydration is not checked without it.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";

import {
  DOC_ROUTE,
  createChecks,
  document,
  expectPaths,
  grepGenerator,
  run as runIn,
  serve as serveIn,
  sleep,
  until,
} from "./harness.ts";
import type { Server } from "./harness.ts";

import { resolveModuleOptions } from "../../src/nuxt/options.ts";

const { values } = parseArgs({
  options: {
    expect: { type: "string", multiple: true, default: [] },
    tag: { type: "string", multiple: true, default: [] },
    info: { type: "string", multiple: true, default: [] },
    api: { type: "string", default: "server/api" },
    ssr: { type: "string" },
    params: { type: "string" },
    values: { type: "string", default: "" },
    probe: { type: "string", multiple: true, default: [] },
    skip: { type: "string", default: "" },
  },
});

const root = process.cwd();
const nuxi = join(root, "node_modules/.bin/nuxt");
const ownTypes = join(root, ".nuxt/route-tools/routes.d.ts");
const nuxtTypes = join(root, ".nuxt/server-routes.d.ts");
const prefix = `/${relative(join(root, "server"), join(root, values.api))}`.replace(/\/$/, "");
const smokeDir = join(root, values.api, "_smoke");
const smokeRoute = {
  file: join(smokeDir, "[id].get.ts"),
  doc: `${prefix}/_smoke/{id}`,
  ownKey: `"${prefix}/_smoke/:id"`,
  nuxtKey: `"/_smoke"`,
};
const mismatchFile = join(smokeDir, "[slug]/mismatch.get.ts");
const chromium = process.env.CHROMIUM;
const { check, finish } = createChecks({ skip: values.skip });
const run = (command: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  runIn(command, args, { cwd: root, env });
const serve = (command: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  serveIn(command, args, { cwd: root, env });

const SMOKE_ENDPOINT = `export default defineEndpoint({ method: "GET", handler: () => ({ smoke: true }) });
`;

const MISMATCH_ENDPOINT = `const params = {
  "~standard": {
    version: 1 as const,
    vendor: "smoke",
    validate: (value: unknown) => ({ value: value as { id: string } }),
    types: undefined as { readonly input: { id: string }; readonly output: { id: string } } | undefined,
  },
};

export default defineEndpoint({ method: "GET", validate: { params }, handler: () => "mismatch" });
`;

const importsFile = join(root, "app/_smoke-imports.check.ts");
const KEPT_IMPORT = "$endpointFetch";
const IMPORTS_CHECK = `import { endpointClient } from "h3-route-tools/nuxt/runtime";

const useSmokeFetch = createUseFetch({ addons: [endpointClient] });

export async function smokeImports() {
  const me = await ${KEPT_IMPORT}("/api/me");
  await useSmokeFetch("/api/me");
  await useEndpointFetch("/api/me");
  return me.session;
}
`;

const read = (file: string) => readFile(file, "utf8").catch(() => "");

function expectDocument(doc: Awaited<ReturnType<typeof document>>): string {
  const paths = expectPaths(doc, { expect: values.expect });
  const { tags: declared = [], info = {} } = (doc ?? {}) as {
    tags?: { name: string }[];
    info?: Record<string, unknown>;
  };
  const tags = declared.map(({ name }) => name);
  const missing = values.tag.filter((tag) => !tags.includes(tag));
  if (missing.length > 0)
    throw new Error(`${DOC_ROUTE} lacks the tags ${missing.join(", ")}, has ${tags.join(", ")}`);
  const wrong = values.info.filter((field) => {
    const [key, ...value] = field.split("=");
    return info[key!] !== value.join("=");
  });
  if (wrong.length > 0)
    throw new Error(`${DOC_ROUTE} lacks the info ${wrong.join(", ")}, has ${JSON.stringify(info)}`);
  return [
    paths,
    ...(values.tag.length > 0 ? [`tags ${tags.join(", ")}`] : []),
    ...(values.info.length > 0 ? [`info ${JSON.stringify(info)}`] : []),
  ].join(", ");
}

async function typecheck(
  env: NodeJS.ProcessEnv = {},
): Promise<{ code: number | null; output: string }> {
  const cache = join(root, ".nuxt/cache/typecheck");
  await rm(cache, { recursive: true, force: true });
  try {
    return await run("pnpm", ["run", "typecheck"], env);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
}

type Rendered = Record<string, string | undefined>;

function rendered(html: string): Rendered {
  return Object.fromEntries(
    [...html.matchAll(/<p id="([\w-]+)">([^<]*)<\/p>/g)].map(([, id, text]) => [id, text]),
  );
}

async function render(
  server: Server,
  path: string,
  headers: Record<string, string> = {},
): Promise<Rendered> {
  const res = await fetch(`${server.url}${path}`, { headers: { accept: "text/html", ...headers } });
  return rendered(await res.text());
}

async function checkSSR(server: Server): Promise<string> {
  if (!values.ssr) return "no SSR page";
  const session = `smoke-${Date.now()}`;
  const page = await render(server, values.ssr, { cookie: `session=${session}` });
  for (const via of ["composable", "request"]) {
    if (page[`${via}-session`] !== session || page[`${via}-network`] !== "false") {
      throw new Error(`${via} did not forward the cookie in-process: ${JSON.stringify(page)}`);
    }
  }
  if (page["global-session"] !== "anonymous" || page["global-network"] !== "false") {
    throw new Error(
      `$endpointFetch did not call in-process without the cookie: ${JSON.stringify(page)}`,
    );
  }
  const direct = (await fetch(`${server.url}/api/me`, {
    headers: { cookie: `session=${session}` },
  }).then((res) => res.json())) as { session: string | null; network: boolean };
  if (direct.session !== session || !direct.network) {
    throw new Error(`/api/me over the network answered ${JSON.stringify(direct)}`);
  }
  return "SSR: useEndpointFetch and useRequestEndpointFetch forward the cookie in-process, $endpointFetch calls in-process without it, the network call sees it";
}

const keysOf = (page: Rendered) => (page.keys ?? "").split(",").filter(Boolean);

function paramsPage(query: Record<string, string>): string {
  return `${values.params}?${new URLSearchParams(query)}`;
}

function paramValues(): [string, string] {
  const [a, b] = values.values.split(",");
  if (!a || !b) throw new Error("--params needs --values <a,b>");
  return [a, b];
}

async function checkKeys(server: Server): Promise<string> {
  if (!values.params) return "no params page";
  const [a, b] = paramValues();
  const first = await render(server, paramsPage({ value: a }));
  const again = await render(server, paramsPage({ value: a }));
  const other = await render(server, paramsPage({ value: b }));
  if (first.value !== a || first.twin !== a || other.value !== b || other.twin !== b) {
    throw new Error(`the params page answered ${JSON.stringify({ first, other })}`);
  }
  const keys = keysOf(first);
  if (keys.length < 2 || new Set(keys).size !== keys.length) {
    throw new Error(`the call sites share a key: ${keys.join(", ")}`);
  }
  if (keysOf(again).join() !== keys.join()) {
    throw new Error(`the keys of ${a} changed between requests: ${keysOf(again).join(", ")}`);
  }
  if (keysOf(other).some((key) => keys.includes(key))) {
    throw new Error(`the keys hold no param value: ${keysOf(other).join(", ")} for ${b}`);
  }
  return `keys ${keys.join(", ")} for ${a}, ${keysOf(other).join(", ")} for ${b}`;
}

/**
 * A runtime file of the module as the app loads it: the source of a stub build, which links
 * `dist/` to `src/`, else the built file.
 */
async function runtimeFile(name: string): Promise<string> {
  const packageDir = join(import.meta.dirname, "../..");
  const entry = await read(join(packageDir, "dist/nuxt/index.mjs"));
  return entry.includes("/src/nuxt/")
    ? join(packageDir, "src/nuxt/runtime/app", `${name}.ts`)
    : join(packageDir, "dist/nuxt/runtime/app", `${name}.mjs`);
}

async function checkTransform(server: Server): Promise<string> {
  if (!values.params) return "no params page";
  const source = (file: string) =>
    fetch(`${server.url}/_nuxt/@fs${file}`).then((res) => res.text());
  const composableFile = await runtimeFile("use-endpoint-fetch");
  if (!/createUseFetch\.__nuxt_factory\(/.test(await source(composableFile))) {
    throw new Error(`createUseFetch is not rewritten in ${composableFile}`);
  }
  const page = await source(join(root, "app/pages", `${values.params}.vue`));
  const injected = [...page.matchAll(/'(\$[\w-]+)' \/\* nuxt-injected \*\//g)].map(
    ([, key]) => key,
  );
  if (injected.length < 2 || new Set(injected).size !== injected.length) {
    throw new Error(`the call sites lack distinct injected keys: ${injected.join(", ")}`);
  }
  return `createUseFetch rewritten to __nuxt_factory, keys ${injected.join(", ")} injected`;
}

async function checkHydration(server: Server): Promise<string> {
  if (!values.params) return "no params page";
  if (!chromium) return "hydration unchecked, CHROMIUM unset";
  const [a, b] = paramValues();
  const browse = async (query: Record<string, string>) => {
    const args = ["--headless", "--no-sandbox", "--disable-gpu", "--virtual-time-budget=5000"];
    const dumped = await runIn(chromium, [...args, "--dump-dom", server.url + paramsPage(query)], {
      cwd: root,
    });
    return rendered(dumped.output);
  };
  const served = await render(server, paramsPage({ value: a }));
  const hydrated = await browse({ value: a });
  if (hydrated.hydrated !== "true" || hydrated.requests !== "0") {
    throw new Error(`the hydration refetched: ${JSON.stringify(hydrated)}`);
  }
  if (keysOf(hydrated).join() !== keysOf(served).join()) {
    throw new Error(`the hydration keys ${hydrated.keys} differ from the SSR keys ${served.keys}`);
  }
  const changed = await browse({ value: a, next: b });
  if (changed.value !== b || changed.twin !== b || changed.requests !== "2") {
    throw new Error(`the params change did not refetch: ${JSON.stringify(changed)}`);
  }
  return `hydrates with the SSR keys and 0 requests, refetches both call sites for ${b}`;
}

async function grepFactory(dir: string): Promise<string> {
  const files = (await readdir(dir)).filter((file) => file.endsWith(".js"));
  for (const file of files) {
    const code = await readFile(join(dir, file), "utf8");
    if (/\.__nuxt_factory\(\{addons:\[/.test(code)) return `createUseFetch rewritten in ${file}`;
  }
  throw new Error(`no rewritten createUseFetch in ${dir}`);
}

async function startBuilt(): Promise<Server> {
  const server = await serve(process.execPath, [join(root, ".output/server/index.mjs")]);
  for (const path of values.probe) {
    const res = await fetch(`${server.url}${path}`);
    if (!res.ok) {
      await server.stop();
      throw new Error(`${path} answered ${res.status}`);
    }
  }
  return server;
}

try {
  await check("types prepared and typechecked", async () => {
    await rm(ownTypes, { force: true });
    const prepared = await run(nuxi, ["prepare"]);
    if (prepared.code !== 0 || !existsSync(ownTypes)) throw new Error(prepared.output);
    const checked = await typecheck();
    if (checked.code !== 0) throw new Error(checked.output);
    return ".nuxt/route-tools/routes.d.ts written, typecheck passes";
  });

  await check("params check fails the typecheck on a mismatched params schema", async () => {
    try {
      await mkdir(dirname(mismatchFile), { recursive: true });
      await writeFile(mismatchFile, MISMATCH_ENDPOINT);
      await run(nuxi, ["prepare"]);
      const checked = await typecheck();
      const message = new RegExp(
        `param 'slug' of '${prefix}/_smoke/:slug/mismatch' is missing from the params schema`,
      );
      if (checked.code === 0 || !message.test(checked.output)) {
        throw new Error(`the typecheck did not report it:\n${checked.output}`);
      }
      return "the typecheck reports the missing param";
    } finally {
      await rm(smokeDir, { recursive: true, force: true });
      await run(nuxi, ["prepare"]);
    }
  });

  await check("autoImports keeps only the listed names", async () => {
    const { app, server } = resolveModuleOptions().autoImports;
    const declared = async (file: string, names: readonly string[]) => {
      const source = await read(join(root, ".nuxt/types", file));
      return names.filter((name) => source.includes(`  const ${name}: typeof import(`));
    };
    try {
      await writeFile(importsFile, IMPORTS_CHECK);
      const checked = await typecheck({ ROUTE_TOOLS_AUTO_IMPORTS: KEPT_IMPORT });
      const globals = [
        ...(await declared("imports.d.ts", app)),
        ...(await declared("server-imports.d.ts", server)),
      ];
      if (globals.join() !== KEPT_IMPORT) {
        throw new Error(`the app and server declare ${globals.join(", ")}`);
      }
      const own = [...checked.output.matchAll(/^(\S+?)\(\d+,\d+\): error TS\d+: (.+)$/gm)]
        .filter(([, file]) => importsFile.endsWith(file!))
        .map(([, , message]) => message);
      if (own.length !== 1 || !own[0]!.startsWith("Cannot find name 'useEndpointFetch'.")) {
        throw new Error(`the smoke file reports ${JSON.stringify(own)}:\n${checked.output}`);
      }
      return `only ${KEPT_IMPORT} declared, useEndpointFetch unknown, endpointClient composes from h3-route-tools/nuxt/runtime`;
    } finally {
      await rm(importsFile, { force: true });
      await run(nuxi, ["prepare"]);
    }
  });

  await check("dev doc and types follow route files", async () => {
    const server = await serve(nuxi, ["dev"], {});
    try {
      await until(async () => (await document(server.url)) !== undefined, {
        timeout: 60_000,
        what: () => `${DOC_ROUTE}:\n${server.output()}`,
      });
      expectDocument(await document(server.url));
      const ssr = [await checkSSR(server), await checkKeys(server), await checkTransform(server)];
      const hasRoute = async () =>
        Object.hasOwn((await document(server.url))?.paths ?? {}, smokeRoute.doc);
      const settle = async (probe: () => Promise<boolean>, present: boolean) => {
        const start = Date.now();
        let settledAt: number | undefined;
        while (Date.now() - start < 4_000) {
          const matches = (await probe()) === present;
          if (!matches) settledAt = undefined;
          else settledAt ??= Date.now() - start;
          await sleep(50);
        }
        return settledAt;
      };
      const follow = async (present: boolean) => {
        const [doc, own, nuxt] = await Promise.all([
          until(async () => (await hasRoute()) === present, {
            timeout: 15_000,
            what: () => `${smokeRoute.doc} to ${present ? "enter" : "leave"} the document`,
          }),
          settle(async () => (await read(ownTypes)).includes(smokeRoute.ownKey), present),
          settle(async () => (await read(nuxtTypes)).includes(smokeRoute.nuxtKey), present),
        ]);
        return { doc, own, nuxt };
      };
      const ms = (value: number | undefined) => (value === undefined ? "stale" : `${value}ms`);
      await mkdir(dirname(smokeRoute.file), { recursive: true });
      await writeFile(smokeRoute.file, SMOKE_ENDPOINT);
      const added = await follow(true);
      await rm(smokeDir, { recursive: true, force: true });
      const removed = await follow(false);
      if (added.own === undefined || removed.own === undefined) {
        throw new Error(`${ownTypes} did not follow ${smokeRoute.file}`);
      }
      return [
        `doc +${added.doc}ms -${removed.doc}ms`,
        `route-tools types +${ms(added.own)} -${ms(removed.own)}`,
        `nuxt server-routes, left to Nuxt, +${ms(added.nuxt)} -${ms(removed.nuxt)}`,
        ...ssr,
      ].join(", ");
    } finally {
      await rm(smokeDir, { recursive: true, force: true });
      await server.stop();
      await run(nuxi, ["prepare"]);
    }
  });

  await check("build writes a static document without the generator", async () => {
    const build = await run(nuxi, ["build"]);
    if (build.code !== 0) throw new Error(build.output);
    if (!existsSync(join(root, ".output/public", DOC_ROUTE))) throw new Error("no static document");
    const found = await grepGenerator(join(root, ".output/server"), { root });
    if (found.length > 0) throw new Error(`generator in ${found.join(", ")}`);
    const server = await startBuilt();
    try {
      const paths = expectDocument(await document(server.url));
      return [
        `${paths}, generator absent from .output/server`,
        await checkSSR(server),
        await checkKeys(server),
        values.params ? await grepFactory(join(root, ".output/public/_nuxt")) : "no params page",
        await checkHydration(server),
      ].join(", ");
    } finally {
      await server.stop();
    }
  });

  await check("build with mode jit ships the generator", async () => {
    const build = await run(nuxi, ["build"], { ROUTE_TOOLS_OPENAPI_MODE: "jit" });
    if (build.code !== 0) throw new Error(build.output);
    if (existsSync(join(root, ".output/public", DOC_ROUTE))) {
      throw new Error("a static document was written");
    }
    const found = await grepGenerator(join(root, ".output/server"), { root });
    if (found.length === 0) throw new Error("no generator in .output/server");
    const server = await startBuilt();
    try {
      const paths = expectDocument(await document(server.url));
      return `${paths}, generator in ${found.join(", ")}`;
    } finally {
      await server.stop();
    }
  });

  await check("failOn error fails a build on an error diagnostic", async () => {
    const build = await run(nuxi, ["build"], { ROUTE_TOOLS_BROKEN: "1" });
    if (build.code === 0) throw new Error(`the build passed:\n${build.output}`);
    if (!/error path-template-conflict/.test(build.output) || !/has errors/.test(build.output)) {
      throw new Error(build.output);
    }
    return "build exits 1 with path-template-conflict";
  });
} finally {
  await rm(smokeDir, { recursive: true, force: true });
}

finish();
