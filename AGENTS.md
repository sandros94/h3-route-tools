# Agent guidelines

## Mandatory: mirror upstream, don't extend it

This library types and validates what h3, rou3, nitro, Nuxt, ofetch and fetchdts already do. It is easy to overreach here. Before adding code, check that it closes a gap in our own contract, not one in theirs.

- Upstream runtime source (in `node_modules`) is the source of truth. It beats upstream docs, our tests and our memory. Verify there before modeling a behavior.
- An upstream limitation gets documented as a known limitation (and an upstream proposal when it fits). Never paper over it with our own shims, flags, normalizations or runtime patches.
- Two of our own pieces disagreeing (types vs our runtime, client vs server, generator vs router) is our bug. Fixing it is not a workaround.
- Follow web standards even where they are inconvenient. Example: `Request.text()` is always UTF-8 per the Fetch spec, so we don't decode other charsets.
- Reuse upstream public tools first (rou3 `routeNodeKeys`, `routeToRegExp`, `InferRouteParams`, h3 utils, `@nuxt/kit` helpers such as `getNitroVersion`) instead of writing our own. Reach for upstream internals (private options, undocumented fields) only when no public tool exists and the gain in our own DX is clear.
- Declare only the dependencies the code actually imports. A Nuxt or nitro module runs inside its host app, so the host framework (`nuxt`, `vue`, server variants) is not a peer.
- No feature for a single hypothetical case. Niche edges go in the limitations doc until a real consumer needs them.
- When we can't know what the runtime will do, refuse (type error or throw) instead of guessing.

The test for any proposed fix: does it change what upstream does, or does it make our types and runtime tell the truth about what upstream does? Only the second belongs in this repo.

## Project

`h3-route-tools`: validation, typing and OpenAPI for h3, nitro and Nuxt endpoints. Endpoints are defined once (`defineEndpoint`, `defineEndpoints`) with Standard Schema validators. The same definition drives runtime validation, typed clients (ofetch, fetchdts) and OpenAPI document generation.

## Repository layout

- `src/index.ts` (`h3-route-tools`): main entry, re-exports `endpoint.ts`, `definition.ts`, `routes.ts`, `wire.ts`
- `src/fetch/` (`h3-route-tools/fetch`): typed client (`createEndpointFetch`), path filling
- `src/fetchdts/` (`h3-route-tools/fetchdts`): projection of routes to fetchdts types
- `src/openapi/` (`h3-route-tools/openapi`): OpenAPI document generation
- `src/rou3/` (`h3-route-tools/rou3`): verbatim rou3 fork (see Generated and vendored code)
- `src/nitro/` (`h3-route-tools/nitro`): nitro module (`routeTools` options, typegen, `register` records, OpenAPI). `src/nitro/runtime/`: the document handlers nitro bundles (`jit`, `prerender`)
- `src/nuxt/` (`h3-route-tools/nuxt`): Nuxt module built on the nitro module, typing Nuxt's own `$fetch` and `useFetch` (request type extractors, a `ServerRoutes` augmentation)
- `src/nuxt/runtime/app/` (`h3-route-tools/nuxt/runtime`, entry `client.ts`): app-side endpoint clients (`$endpointFetch`, `useRequestEndpointFetch`, `useEndpointFetch`, `endpointClient`), own `tsconfig.json`
- `src/cli.ts`: the `h3-route-tools` bin (`h3-route-tools nitro prepare [dir]` writes the route types of a nitro app)
- `src/_internal/`: shared internals, not exported as a subpath
- `test/`: vitest suites, mirroring `src/` (`test/openapi/`, `test/_internal/`, `test/rou3/`, `test/nitro/`, `test/nuxt/`)
- `test/nitro/fixtures/app/`: the nitro app the nitro module's e2e tests and type probes run against, own `tsconfig.json`, no `package.json`. `test/nitro/fixtures/*.ts`: module shapes for the nitro unit and type tests
- `test/nitro/harness.ts`: builds, prerenders and serves the nitro fixture in-process through `nitro/builder`
- `test/nuxt/fixtures/app/`: the Nuxt app (with the `layers/catalog` layer) the Nuxt module's e2e tests and type probes run against, own `tsconfig.json`, no `package.json`. `test/nuxt/fixtures/modules.ts`: module shapes for the Nuxt type tests
- `test/nuxt/fixtures/defaults/`: a Nuxt app with the module's default options, for the type of the stable auto-imported `useEndpointFetch`, own `tsconfig.json`, no `package.json`
- `test/registry/`: type tests for the route registry augmentation, own `tsconfig.json`
- `test/runtime/`: runtime matrix (node, bun, deno, workerd) run against `dist/`
- `test/fixtures/`: shared fixtures (rou3 alias, nitro and Nuxt type fixtures, the broken `conflicting-handlers/` of the nitro and Nuxt `failOn` tests, the `shadowing-handlers/` of the nitro `record-shadowed` e2e test)
- `docs/limitations/`: known limitations, an `index.md` (with the library's own design limits under "Our choices") and one page per upstream
- `playgrounds/h3-*`: example h3 apps (pnpm workspace packages), used for typecheck
- `playgrounds/nuxt-polls/`: a Nuxt poll app (SQLite through nitro's `useDatabase`) typing Nuxt's own `useFetch` and `$fetch`, without the endpoint clients, used for typecheck
- `playgrounds/nuxt-tracker/`: a full-stack Nuxt issue tracker (accounts, sessions, SQLite through nitro's `useDatabase`) on the Nuxt module, used for typecheck. Its built server needs `NUXT_APP_SECRET` (see its `.env.example`)
- `playgrounds/nitro-links/`: a nitro link shortener API (accounts, sessions, SQLite through `useDatabase`, `302` redirects recording clicks, an NDJSON click report, an HTML admin page) on the nitro module, used for typecheck. Its server needs `NITRO_SESSION_PASSWORD` (see its `.env.example`)

Notes:

- Public subpaths are declared in `package.json` `exports` and in `build.config.ts` `entries`. Keep both in sync. The nitro, Nuxt and CLI entries are a separate node bundle that keeps `h3-route-tools/*` external, and `src/nitro/runtime/` and `src/nuxt/runtime/` are transformed file by file.
- `src/` imports `h3-route-tools/rou3` through the package self-reference. The build keeps it external, so a bundler alias can swap it library-wide.

## Commands

- Runtime: Node `>=26.13.0`, pnpm `12.23.0` (`devEngines`). `.ts` scripts run directly with `node` (no tsx).
- Install: `pnpm install`.
- Prepare: `pnpm dev:prepare` (stub build, git hooks, route types of the nitro fixture, `nuxt prepare` of the Nuxt fixtures, each playground's `dev:prepare`). Run it once after install. Typecheck and tests resolve `h3-route-tools/*` through `dist/`, so they need at least `pnpm stub`.
- Build: `pnpm build` (obuild, `dist/`). `pnpm stub` for a stub build.
- Lint and format: `pnpm lint` (oxlint + `oxfmt --check`), `pnpm fmt` to fix.
- Typecheck: `pnpm typecheck` (root project, then `test/registry` and `src/nuxt/runtime/app`, then the bin (`node dist/cli.mjs nitro prepare`) and `tsc` of `test/nitro/fixtures/app`, then `nuxt prepare` and `tsc -b` of `test/nuxt/fixtures/app` and `test/nuxt/fixtures/defaults`).
- Tests: `pnpm test` (vitest projects: `h3-route-tools`, every `test/**/*.test.ts` but the alias and e2e tests, `rou3-alias`, `nitro-fixture`, the `test/nitro/*.e2e.test.ts`, and `nuxt-fixture`, the `test/nuxt/*.e2e.test.ts`). `pnpm test:coverage` for coverage of `src/`.
- The Nuxt browser tests need Chromium: `pnpm exec playwright-core install chromium-headless-shell`.
- Runtime matrix: `pnpm test:runtimes` (builds, then `test/runtime/matrix.mjs` runs the requests of `test/runtime/suite.mjs` on node, bun, deno, workerd via miniflare). Bun and Deno come from PATH or `~/.bun/bin`, `~/.deno/bin`.
- Playground typecheck: `pnpm typecheck:playgrounds`. Single playground: `pnpm -C playgrounds/<name> typecheck`.
- Pre-commit hook (simple-git-hooks): `pnpm stub && pnpm lint && pnpm typecheck`.
- CI (`.github/workflows/ci.yml`): `dev:prepare`, `lint`, `typecheck`, `typecheck:playgrounds`, Chromium install, `test`, `build`, then a pkg.pr.new preview publish.

## Testing conventions

- Runtime tests: `*.test.ts`. Type tests: `*.types.test.ts` with `expectTypeOf` (the lint rule `vitest/expect-expect` is off for them).
- Type tests are checked by `pnpm typecheck` (tsc includes `test/**`), not by vitest typecheck mode.
- The nitro and Nuxt fixtures use `*.check.ts` files: type-level assertions checked by their `typecheck`. The fixtures' probes use `expectTypeOf` and `@ts-expect-error` with a reason. The nitro fixture's probes sit at its root, the Nuxt fixture's in `app/` or `server/`, which picks the `.nuxt` tsconfig checking them.
- nitro module e2e tests: `test/nitro/*.e2e.test.ts`, run with `test/nitro/harness.ts` against `test/nitro/fixtures/app/`, each app with its own build and output dirs in the gitignored `test/nitro/.tmp/`. Config variants are config overrides of the fixture. Dev tests run on a copy of the fixture in `test/nitro/.tmp/`.
- Nuxt module e2e tests: `test/nuxt/*.e2e.test.ts`, run with `@nuxt/test-utils/e2e` (`setup`, `$fetch`, `createPage`) or `@nuxt/kit` (`loadNuxt`, `buildNuxt`) against `test/nuxt/fixtures/app/`. Config variants are `nuxtConfig` overrides of the fixture. Dev tests run on a copy of the fixture in the gitignored `test/nuxt/.tmp/`.
- `test/rou3/drift.test.ts` compares the fork against the installed `rou3`. `test/rou3/alias.test.ts` runs in its own vitest project with `h3-route-tools/rou3` aliased.
- `test/packaging.test.ts` builds with `build.config.ts` into a temp dir and checks chunk boundaries between subpaths.
- OpenAPI output is validated with `test/openapi/oas-validator.ts` (also used by the nitro build and workerd e2e tests).

## Code conventions

- TypeScript `~7.0.2` (native `tsc`). Strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `nodenext` resolution.
- Relative imports carry the `.ts` extension. Type-only imports use separate `import type` statements.
- Formatting: oxfmt (`.oxfmtrc.json`: 2 spaces, double quotes, semicolons, trailing commas). Linting: oxlint, type-aware (`.oxlintrc.json`).
- JSDoc on exported API: describes usage, usually with an `@example`. Script and harness files start with a block comment documenting how to run them and their flags.
- Endpoint definitions order their keys `method`, `openapi`, `validate`, `stream`, `decodeParams`, then `middleware`, then `handler` or the methods (`get`, `head`, `post`, `put`, `patch`, `delete`, then the rest), with an empty line between those three groups. A method object keeps the same order without empty lines. Inside `validate`: `params`, `query`, `headers`, `body`, `response` (statuses ascending), `onError`.

## Generated and vendored code

- Releases go through `.github/workflows/release.yml` (uppt draft `release/vX.Y.Z` PRs from conventional commits). Do not edit `CHANGELOG.md` or bump the version by hand.
