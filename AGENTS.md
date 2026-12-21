# h3-route-tools

Validation, typing and OpenAPI for h3, nitro and Nuxt endpoints. An endpoint is defined once with `defineEndpoint` or `defineEndpoints` and Standard Schema validators, and that one definition drives the runtime validation, the typed clients (ofetch, fetchdts) and the OpenAPI document.

## Read when

| Task                                                             | Read                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Changing what an endpoint does at runtime, or its types          | README `Endpoints`, and the JSDoc of `src/core/endpoint.ts`               |
| Modeling a behavior of h3, rou3, nitro, Nuxt, ofetch or fetchdts | that package's runtime source in `node_modules`, then `docs/limitations/` |
| Adding or changing a known limitation                            | `docs/limitations/index.md`, and the page of its upstream                 |
| Writing or changing tests, fixtures or harnesses                 | `test/AGENTS.md`                                                          |
| Changing a playground                                            | `playgrounds/AGENTS.md`                                                   |

## Separate endpoint behavior from host behavior

This library tests proposals for h3 in real applications. An endpoint can implement a proposal before h3 ships it. Keep the change local to the endpoint and document where its contract differs from the host's.

- Upstream runtime source in `node_modules` is the source of truth. It beats upstream docs, our tests and our memory, so verify a behavior there before modeling it.
- Document an upstream limitation as a known limitation, with an upstream proposal when one fits. Never paper over it with our own shims, flags, normalizations or runtime patches.
- Two of our own pieces disagreeing (types and our runtime, client and server, generator and router) is our bug, and fixing it is not a workaround.
- Follow web standards even where they're inconvenient. `Request.text()` is always UTF-8 per the Fetch spec, for example, so we don't decode other charsets.
- Reuse upstream public tools first, such as rou3's `routeNodeKeys`, `routeToRegExp` and `InferRouteParams`, h3's utils, and `@nuxt/kit` helpers like `getNitroVersion`. Reach for upstream internals (private options, undocumented fields) only when no public tool exists and the gain in our own developer experience is clear.
- Declare only the dependencies the code imports. A Nuxt or nitro module runs inside its host app, so the host framework (`nuxt`, `vue`, the server variants) is not a peer.
- Build no feature for a single hypothetical case. Niche edges go in the limitations docs until a real consumer needs them.
- When we can't know what the runtime will do, refuse with a type error or a throw instead of guessing.

Test both sides of the boundary. An improvement to our validators must not change what an ordinary h3 handler does.

## Entries

`src/core/` holds the h3 and JSON-RPC endpoints, clients and OpenAPI generator. `src/nitro/` and `src/nuxt/` hold the integrations. `test/` mirrors these three directories. The build mirrors `src/` in `dist/`, but public imports omit `core/`:

- `h3-route-tools`: `src/core/index.ts`, re-exporting `endpoint.ts`, `definition.ts`, `routes.ts`, `wire.ts` and the public validation diagnostics from `src/core/_internal/validation.ts`. `getValidationFailure(event, error)` matches both arguments. A single event can have several failures, and requests can share a frozen `HTTPError`.
- `h3-route-tools/json-rpc`: `src/core/json-rpc.ts`. `defineJSONRPCEndpoint(definition, options?)` mounts inline or reusable `defineJSONRPCMethod` definitions over HTTP or WebSocket. `InferJSONRPCMethods` reads an endpoint or a method map. h3 owns the transport. `src/core/_internal/json-rpc.ts` owns dispatch, middleware and per-reply encoding. Keep failures local to each invocation, never keyed by a shared event, peer or potentially repeated ID. Validate the final success once after middleware.
- `h3-route-tools/json-rpc/internal`: `src/core/json-rpc/internal.ts`. `defineErrors(definitions)` and `defineProtocol(options)` bind a protocol's error catalog and pre-dispatch inspection to single-request HTTP methods. `call.protocol` holds checked metadata independently of `call.params`. `call.channel` opens h3 SSE explicitly or on the first notification. `call.signal` includes premature stream closure. Check required HTTP errors before opening. Keep protocol-specific rules in the consumer.
- `h3-route-tools/fetch`: `src/core/fetch/`, the typed client (`createEndpointFetch`) and path filling. `src/core/fetch/route-pattern.ts` reads a route's expansions on rou3's public API.
- `h3-route-tools/fetchdts`: `src/core/fetchdts/`, the projection of routes onto fetchdts types.
- `h3-route-tools/openapi`: `src/core/openapi/`, the document generator.
- `h3-route-tools/nitro`: `src/nitro/`, the nitro module (`routeTools` options, route types, `register` records, OpenAPI). `src/nitro/runtime/` holds the document handlers nitro bundles (`jit`, `prerender`).
- `h3-route-tools/nuxt`: `src/nuxt/`, the Nuxt module built on the nitro module, typing Nuxt's own `$fetch` and `useFetch`. `src/nuxt/schemas/` extracts the endpoints' input schemas into `#build/route-tools/schemas/` templates, with the build plugin (unplugin, for every builder Nuxt supports) rewriting `getEndpointSchemas` calls to them. Scope Impound to direct imports from the generated client schema files. It must not change the app's own import rules.
- `h3-route-tools/nuxt/runtime`: `src/nuxt/runtime/app/client.ts`, the app-side endpoint clients and `getEndpointSchemas`, with its own `tsconfig.json`.
- The `h3-route-tools` bin: `src/cli.ts`. `h3-route-tools nitro prepare [dir]` writes the route types of a nitro app.

Shared internals live in `src/core/_internal/`, which is no subpath. Each layer exposes the internals a higher layer needs through its `/internal` subpath (`src/core/internal.ts` for `h3-route-tools/internal`, then `src/core/json-rpc/internal.ts`, `src/core/fetch/internal.ts`, `src/core/openapi/internal.ts`, `src/nitro/internal.ts` and `src/nuxt/internal.ts`). Such a file only re-exports, tags each export `@internal` and carries no semver promise. A type-only `/internal` entry declares only its `types` condition. Keep the runtime of `h3-route-tools/internal` free of h3 and transport imports. Its `checkSchema(schema, value)` distinguishes values, reported issues and exceptions without choosing a response.

The nitro and Nuxt entries share the core's bundle and keep `h3-route-tools/*` external, so the `src/core/_internal/` modules they use land in shared chunks instead of copies. The bin is its own bundle, and `src/nitro/runtime/` and `src/nuxt/runtime/` are transformed file by file. The declaration of `useEndpointFetch` in `src/nuxt/runtime/app/endpoint-use-fetch.ts` ships through the types-only `h3-route-tools/nuxt/internal` entry instead. Point `typeFrom` at package exports for app imports. Nuxt's `#imports` drops `.mjs` from file paths, so TypeScript misses their `.d.mts` files. The nitro module resolves its document handlers through their own exports (`./nitro/runtime/jit`, `./nitro/runtime/prerender`), never by a path next to its own module, since the build moves that module into a shared chunk.

## Commands

- Runtime: Node `>=26.13.0` and pnpm `12.23.0` (`devEngines`). `.ts` scripts run directly with `node`, without tsx.
- Install with `pnpm install`, then run `pnpm dev:prepare` once: the stub build, the git hooks, the route types of the nitro fixture, `nuxt prepare` of the Nuxt fixtures and each playground's `dev:prepare`. Typecheck and tests resolve `h3-route-tools/*` through `dist/`, so they need at least `pnpm stub`.
- Build: `pnpm build` (obuild, into `dist/`), or `pnpm stub` for a stub build.
- Lint and format: `pnpm lint` (oxlint, then `oxfmt --check`), and `pnpm fmt` to fix.
- Typecheck: `pnpm typecheck`. It checks the root project, `test/core/registry` and `src/nuxt/runtime/app`, then runs the bin (`node dist/cli.mjs nitro prepare`) and `tsc` on `test/nitro/fixtures/app`, then `nuxt prepare` and `tsc -b` on `test/nuxt/fixtures/app` and `test/nuxt/fixtures/defaults`.
- Tests: `pnpm test`, or `pnpm exec vitest run test/core/routes.test.ts` for one file. `pnpm test:coverage` measures the coverage of `src/`. The Nuxt browser tests need Chromium: `pnpm exec playwright-core install chromium-headless-shell`.
- Runtime matrix: `pnpm test:runtimes` builds, then `test/core/runtime/matrix.mjs` runs the requests of `test/core/runtime/suite.mjs` on node, bun, deno and workerd (through miniflare). Bun and Deno come from `PATH`, `~/.bun/bin` or `~/.deno/bin`.
- Playgrounds: `pnpm typecheck:playgrounds`, or `pnpm -C playgrounds/<name> typecheck` for one.
- The pre-commit hook (simple-git-hooks) runs `pnpm stub && pnpm lint && pnpm typecheck`.
- CI (`.github/workflows/ci.yml`) runs `dev:prepare`, `lint`, `typecheck`, `typecheck:playgrounds`, the Chromium install, `build`, then `test` against the built `dist/`, then a pkg.pr.new preview publish.

## Conventions

- TypeScript `~7.0.2` (native `tsc`): strict, with `noUncheckedIndexedAccess`, `verbatimModuleSyntax` and `nodenext` resolution.
- Relative imports carry the `.ts` extension. Type-only imports are separate `import type` statements.
- Path utils come from `pathe`, never `node:path`, as in nitro and Nuxt: they give forward slashes on every platform.
- Formatting is oxfmt (`.oxfmtrc.json`: 2 spaces, double quotes, semicolons, trailing commas). Linting is oxlint, type-aware (`.oxlintrc.json`).
- Exported API carries JSDoc describing its usage, usually with an `@example`. A script or harness file starts with a block comment documenting how to run it and its flags.
- Endpoint definitions order their keys `method`, `openapi`, `validate`, `raw`, `decodeParams`, then `middleware`, then `handler` or the methods (`get`, `head`, `post`, `put`, `patch`, `delete`, then the rest), with an empty line between those three groups. A method object keeps the same order without empty lines. Inside `validate`: `params`, `query`, `headers`, `body`, `response` (statuses ascending), `onError`.
- Endpoint middleware and handlers read schema outputs on `event.validated`, including `await event.validated.body()`. Use `getEndpointInput(event)` to mix validated and raw parts. Native readers bypass validation and consume the stream. A custom `{ schema, parse }` entry reads the request in `parse(req, event)` before validation. Only the schema describes the client input and OpenAPI request.
- Endpoint middleware runs after the method, media type, params, query and headers checks. For authentication before those checks use host middleware.

## Files that change together

- A public subpath: `package.json` `exports` and `build.config.ts` `entries`.
- A change to what an agent file states (this one, `test/AGENTS.md`, `playgrounds/AGENTS.md`): that file, in the same change.

## Generated files

- Releases go through `.github/workflows/release.yml`, where uppt drafts `release/vX.Y.Z` pull requests from conventional commits. Never edit `CHANGELOG.md` or bump the version by hand.
