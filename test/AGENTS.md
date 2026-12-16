# Tests

vitest runs three projects: `h3-route-tools` (every `test/**/*.test.ts` but the e2e tests), `nitro-fixture` (`test/nitro/*.e2e.test.ts` and `test/nitro/fixtures/app/*.e2e.test.ts`) and `nuxt-fixture` (`test/nuxt/*.e2e.test.ts` and `test/nuxt/fixtures/app/app/*.e2e.test.ts`).

## Where tests go

- Tests mirror `src/` under `core/`, `nitro/` and `nuxt/`. For example, `src/core/routes.ts` is tested in `test/core/routes.test.ts`, with one top-level `describe` per export, named as the export.
- e2e tests and their harnesses sit beside the unit tests, in `test/nitro/` and `test/nuxt/`.
- `test/core/registry/`: type tests for the route registry augmentation, with their own `tsconfig.json`.
- `test/core/runtime/`: the runtime matrix (node, bun, deno, workerd), run against `dist/`.

## What a test asserts

- Each behavior is tested once, where it lives. A runtime behavior gets one runtime test against a real app: a client call the endpoint answers, a request a handler serves, a document the generator writes. That test carries the type assertions (`expectTypeOf`, `@ts-expect-error` with a reason) on the values it checks, so a type drifting from the runtime fails it.
- A type test repeating a call a runtime test already makes and type-asserts is a duplicate. A type-only test stays only for a subject that exists only at the type level and whose runtime is tested elsewhere (the route registry augmentation, the type errors of a generated route module), or one a runtime check would need a nitro or Nuxt build for. It types real definitions or fixture modules, never type arguments alone.
- A refusal shares its test with the accepted case next to it.
- `pnpm typecheck` checks the type assertions, since `tsc` includes `test/**`, not vitest's typecheck mode. The lint rule `vitest/expect-expect` is on for every test, and counts `expectTypeOf`.
- Fixtures don't overlap: no behavior is asserted in two fixtures, or in a fixture and a unit test. A variation of config alone is a config override of an existing fixture. A new fixture needs its own source tree or its own prepared types.

## Fixtures and harnesses

- `test/core/fixtures/`: `issue-api.ts` and `fetch-endpoints.ts` hold the endpoints of the core tests, `endpoint-types.ts` the type helpers of the endpoint tests.
- `test/nitro/fixtures/`: `conflicting-handlers/` serves the nitro and Nuxt `failOn` tests and the nitro `routes.test.ts`. `shadowing-handlers/` serves the nitro `record-shadowed` e2e tests and `routes.test.ts`.
- `test/nitro/fixtures/app/`: the nitro app the nitro module's tests, e2e tests and type probes run against, with its own `tsconfig.json` and no `package.json`. Its `*.e2e.test.ts` are the typed e2e tests, typed by its tsconfig and the route types generated for it. `test/nitro/fixtures/*.ts` hold module shapes for the nitro unit and type tests.
- `test/nitro/harness.ts` creates the nitro of the fixture through `nitro/builder` (`createFixture`, without a build, for the unit tests), and builds, prerenders and serves it in-process.
- `test/nuxt/fixtures/`: the `unread-schemas` e2e tests use `unread-records/`. The `schemas-build` e2e tests use the `protected-schemas/` record and `filled-path/` page.
- `test/nuxt/fixtures/app/`: the Nuxt app (with the `layers/catalog` layer) the Nuxt module's e2e tests and type probes run against, with its own `tsconfig.json` and no `package.json`. Its `app/*.e2e.test.ts` are the typed e2e tests, typed by its `.nuxt` tsconfig, which types Nuxt's own `$fetch` by the app's routes. `test/nuxt/fixtures/modules.ts` holds module shapes for the Nuxt type tests.
- `test/nuxt/fixtures/defaults/`: a Nuxt app with the module's default options, typing the auto-imported `useEndpointFetch` under the defaults, with its own `tsconfig.json` and no `package.json`.
- `test/nuxt/harness.ts` builds the Nuxt fixture through `@nuxt/kit`, each build in a dir of its own, and reads what a build or a page outputs.

## nitro and Nuxt fixtures

- The fixtures' `*.check.ts` files hold type-level assertions, checked by their `typecheck`, written with `expectTypeOf` and `@ts-expect-error` with a reason. The nitro fixture's probes sit at its root. The Nuxt fixture's sit in `app/` or `server/`, which picks the `.nuxt` tsconfig checking them.
- nitro module unit tests set up a real nitro of the fixture (`createFixture`), never a stub.
- nitro e2e tests run with `test/nitro/harness.ts` against `test/nitro/fixtures/app/`, each app with its own build and output dirs in the gitignored `test/nitro/.tmp/`. Config variants are config overrides of the fixture. Dev tests run on a copy of the fixture in `test/nitro/.tmp/`.
- Nuxt e2e tests run with `@nuxt/test-utils/e2e` (`setup`, `$fetch`, `createPage`) or `@nuxt/kit` (`loadNuxt`, `buildNuxt`) against `test/nuxt/fixtures/app/`. The typed ones make their calls through Nuxt's typed `$fetch` and carry their type assertions. Config variants are `nuxtConfig` overrides of the fixture, the webpack and rspack builders (dev dependencies) included. Dev tests run on a copy of the fixture in the gitignored `test/nuxt/.tmp/`.

## Specific suites

- `test/core/fetch/route-pattern.test.ts` checks the route reader against the installed `rou3`, on listed patterns and a generated corpus.
- `test/packaging.test.ts` builds with `build.config.ts` into a temp dir and checks the chunk boundaries between subpaths.
- `test/core/openapi/oas-validator.ts` validates OpenAPI output, in the generator tests and in the nitro build and workerd e2e tests.
