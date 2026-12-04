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
- `src/nitro/` (`h3-route-tools/nitro`): nitro module (`routeTools` options, typegen, `register` records, OpenAPI). `src/nitro/runtime/`: the document handlers nitro bundles (`jit`, `prerender`)
- `src/nuxt/` (`h3-route-tools/nuxt`): Nuxt module built on the nitro module, typing Nuxt's own `$fetch` and `useFetch` (request type extractors, a `ServerRoutes` augmentation)
- `src/nuxt/schemas/`: the client schemas of the Nuxt module, extracting the endpoints' input schemas from their source into `#build/route-tools/schemas/` templates, and the build plugin (unplugin, for every builder Nuxt supports) rewriting `getEndpointSchemas` calls to them
- `src/nuxt/runtime/app/` (`h3-route-tools/nuxt/runtime`, entry `client.ts`): app-side endpoint clients (`$endpointFetch`, `useRequestEndpointFetch`, `useEndpointFetch`, `endpointClient`) and the client schemas lookup (`getEndpointSchemas`), own `tsconfig.json`
- `src/cli.ts`: the `h3-route-tools` bin (`h3-route-tools nitro prepare [dir]` writes the route types of a nitro app)
- `src/_internal/`: shared internals, not exported as a subpath
- `test/`: vitest suites mirroring `src/`, one `test/a/b.test.ts` for each tested `src/a/b.ts`, with the e2e tests and their harnesses beside the unit tests in `test/nitro/` and `test/nuxt/`
- `test/nitro/fixtures/app/`: the nitro app the nitro module's e2e tests and type probes run against, own `tsconfig.json`, no `package.json`. `test/nitro/fixtures/*.ts`: module shapes for the nitro unit and type tests
- `test/nitro/harness.ts`: builds, prerenders and serves the nitro fixture in-process through `nitro/builder`
- `test/nitro/stub.ts`: the nitro stub of the fixture the nitro module's unit tests set up against
- `test/nuxt/fixtures/app/`: the Nuxt app (with the `layers/catalog` layer) the Nuxt module's e2e tests and type probes run against, own `tsconfig.json`, no `package.json`. `test/nuxt/fixtures/modules.ts`: module shapes for the Nuxt type tests
- `test/nuxt/harness.ts`: builds the Nuxt fixture through `@nuxt/kit`, each build in a dir of its own, and reads what a build or a page outputs
- `test/nuxt/fixtures/defaults/`: a Nuxt app with the module's default options, for the type of the auto-imported `useEndpointFetch` under the defaults, own `tsconfig.json`, no `package.json`
- `test/registry/`: type tests for the route registry augmentation, own `tsconfig.json`
- `test/runtime/`: runtime matrix (node, bun, deno, workerd) run against `dist/`
- `test/fixtures/`: shared fixtures (the endpoints of the core tests in `issue-api.ts` and `fetch-endpoints.ts`, the type helpers of the endpoint tests in `endpoint-types.ts`, nitro and Nuxt type fixtures, the broken `conflicting-handlers/` of the nitro and Nuxt `failOn` tests, the `shadowing-handlers/` of the nitro `record-shadowed` e2e test, the `unread-records/` record of the Nuxt `unread-schemas` e2e test, the `protected-schemas/` record of the Nuxt `schemas-build` e2e test)
- `docs/limitations/`: known limitations, an `index.md` (with the library's own design limits under "Our choices") and one page per upstream
- `playgrounds/h3-*`: example h3 apps (pnpm workspace packages), used for typecheck
- `playgrounds/nuxt-polls/`: a Nuxt poll app (SQLite through nitro's `useDatabase`, Valibot schemas) typing Nuxt's own `useFetch` and `$fetch`, without the endpoint clients, and validating its new-poll form before submitting with Formisch on the endpoint's own schema (`getEndpointSchemas`), used for typecheck
- `playgrounds/nuxt-tracker/`: a full-stack Nuxt issue tracker (accounts, sessions, SQLite through nitro's `useDatabase`) on the Nuxt module, used for typecheck. Its sign-up shares a `shared/utils` schema that each side extends with the data checks only it can run: the server against the database, the app through `/api/auth/_check`. Its built server needs `NUXT_APP_SECRET` (see its `.env.example`)
- `playgrounds/nitro-links/`: a nitro link shortener API (accounts, sessions, SQLite through `useDatabase`, `302` redirects recording clicks, an NDJSON click report, an HTML admin page) on the nitro module, used for typecheck. Its server needs `NITRO_SESSION_PASSWORD` (see its `.env.example`)

Notes:

- Public subpaths are declared in `package.json` `exports` and in `build.config.ts` `entries`. Keep both in sync.
- Each layer exposes the internals a higher layer needs through its `/internal` subpath (`src/internal.ts` → `h3-route-tools/internal`, `src/fetch/internal.ts`, `src/openapi/internal.ts`, `src/nitro/internal.ts`), which only re-exports, tags each export `@internal` and carries no semver promise. A type-only `/internal` entry declares only its `types` condition.
- The nitro and Nuxt entries share the core's bundle, keeping `h3-route-tools/*` external, so the `src/_internal/` modules they use land in shared chunks instead of copies. The CLI is its own bundle, and `src/nitro/runtime/` and `src/nuxt/runtime/` are transformed file by file.
- `src/fetch/route-pattern.ts` reads the expansions of a route on rou3's public API (rou3 is a dependency, kept external by the build).

## Commands

- Runtime: Node `>=26.13.0`, pnpm `12.23.0` (`devEngines`). `.ts` scripts run directly with `node` (no tsx).
- Install: `pnpm install`.
- Prepare: `pnpm dev:prepare` (stub build, git hooks, route types of the nitro fixture, `nuxt prepare` of the Nuxt fixtures, each playground's `dev:prepare`). Run it once after install. Typecheck and tests resolve `h3-route-tools/*` through `dist/`, so they need at least `pnpm stub`.
- Build: `pnpm build` (obuild, `dist/`). `pnpm stub` for a stub build.
- Lint and format: `pnpm lint` (oxlint + `oxfmt --check`), `pnpm fmt` to fix.
- Typecheck: `pnpm typecheck` (root project, then `test/registry` and `src/nuxt/runtime/app`, then the bin (`node dist/cli.mjs nitro prepare`) and `tsc` of `test/nitro/fixtures/app`, then `nuxt prepare` and `tsc -b` of `test/nuxt/fixtures/app` and `test/nuxt/fixtures/defaults`).
- Tests: `pnpm test` (vitest projects: `h3-route-tools`, every `test/**/*.test.ts` but the e2e tests, `nitro-fixture`, the `test/nitro/*.e2e.test.ts`, and `nuxt-fixture`, the `test/nuxt/*.e2e.test.ts`). `pnpm test:coverage` for coverage of `src/`.
- The Nuxt browser tests need Chromium: `pnpm exec playwright-core install chromium-headless-shell`.
- Runtime matrix: `pnpm test:runtimes` (builds, then `test/runtime/matrix.mjs` runs the requests of `test/runtime/suite.mjs` on node, bun, deno, workerd via miniflare). Bun and Deno come from PATH or `~/.bun/bin`, `~/.deno/bin`.
- Playground typecheck: `pnpm typecheck:playgrounds`. Single playground: `pnpm -C playgrounds/<name> typecheck`.
- Pre-commit hook (simple-git-hooks): `pnpm stub && pnpm lint && pnpm typecheck`.
- CI (`.github/workflows/ci.yml`): `dev:prepare`, `lint`, `typecheck`, `typecheck:playgrounds`, Chromium install, `test`, `build`, then a pkg.pr.new preview publish.

## Testing conventions

- Tests mirror `src/`: `src/a/b.ts` → `test/a/b.test.ts`, one top-level `describe` per export, named as the export.
- Each behavior is tested once, where it lives. A runtime behavior gets one runtime test against a real app (a client call the endpoint answers, a request a handler serves, a document the generator writes), which carries the type assertions (`expectTypeOf`, `@ts-expect-error` with a reason) on the values it checks: a type that drifts from the runtime fails it. A type test repeating a call a runtime test already makes and type-asserts is a duplicate. A type-only test stays only for a subject that exists only at the type level and whose runtime is tested elsewhere (the route registry augmentation, the type errors of a generated route module), or that a runtime check would need a nitro or Nuxt build for. It types real definitions or fixture modules, never type arguments alone. A refusal shares its test with the accepted case next to it.
- Type assertions are checked by `pnpm typecheck` (tsc includes `test/**`), not by vitest typecheck mode. The lint rule `vitest/expect-expect` is on for every test, and counts `expectTypeOf`.
- The nitro and Nuxt fixtures use `*.check.ts` files: type-level assertions checked by their `typecheck`. The fixtures' probes use `expectTypeOf` and `@ts-expect-error` with a reason. The nitro fixture's probes sit at its root, the Nuxt fixture's in `app/` or `server/`, which picks the `.nuxt` tsconfig checking them.
- nitro module e2e tests: `test/nitro/*.e2e.test.ts`, run with `test/nitro/harness.ts` against `test/nitro/fixtures/app/`, each app with its own build and output dirs in the gitignored `test/nitro/.tmp/`. Config variants are config overrides of the fixture. Dev tests run on a copy of the fixture in `test/nitro/.tmp/`.
- Nuxt module e2e tests: `test/nuxt/*.e2e.test.ts`, run with `@nuxt/test-utils/e2e` (`setup`, `$fetch`, `createPage`) or `@nuxt/kit` (`loadNuxt`, `buildNuxt`) against `test/nuxt/fixtures/app/`. Config variants are `nuxtConfig` overrides of the fixture, the webpack and rspack builders (dev dependencies) included. Dev tests run on a copy of the fixture in the gitignored `test/nuxt/.tmp/`.
- `test/fetch/route-pattern.test.ts` checks the route reader against the installed `rou3`, on listed patterns and a generated corpus.
- `test/packaging.test.ts` builds with `build.config.ts` into a temp dir and checks chunk boundaries between subpaths.
- OpenAPI output is validated with `test/openapi/oas-validator.ts` (also used by the nitro build and workerd e2e tests).

## Code conventions

- TypeScript `~7.0.2` (native `tsc`). Strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `nodenext` resolution.
- Relative imports carry the `.ts` extension. Type-only imports use separate `import type` statements.
- Path utils come from `pathe`, never `node:path`, as nitro and Nuxt do: forward slashes on every platform.
- Formatting: oxfmt (`.oxfmtrc.json`: 2 spaces, double quotes, semicolons, trailing commas). Linting: oxlint, type-aware (`.oxlintrc.json`).
- JSDoc on exported API: describes usage, usually with an `@example`. Script and harness files start with a block comment documenting how to run them and their flags.
- Endpoint definitions order their keys `method`, `openapi`, `validate`, `raw`, `decodeParams`, then `middleware`, then `handler` or the methods (`get`, `head`, `post`, `put`, `patch`, `delete`, then the rest), with an empty line between those three groups. A method object keeps the same order without empty lines. Inside `validate`: `params`, `query`, `headers`, `body`, `response` (statuses ascending), `onError`.

## Generated and vendored code

- Releases go through `.github/workflows/release.yml` (uppt draft `release/vX.Y.Z` PRs from conventional commits). Do not edit `CHANGELOG.md` or bump the version by hand.
