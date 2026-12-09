# Nuxt

Describes Nuxt 4.7.0 and vue-tsc 3.3.14.

## Plain handlers and files without a method suffix in Nuxt's `$fetch`

Nuxt types each handler file once per method it is registered for, and a file without a method suffix as one type for every method, through extractors that receive the handler but no method. The module passes its own extractors, so a method file's endpoint is typed as it accepts its query and body. Files without a method suffix and the routes of `register` records are typed by the module's `ServerRoutes` augmentation instead, each method on its own, since one type for every method cannot describe a multi-method endpoint. Two gaps remain:

- A plain h3 handler in a method file falls back to Nuxt's stock extractors, whose body extractor drops `FormData` and `URLSearchParams` from a body union, so a form-only body is untyped.
- Nuxt offers path completions in `$fetch` and `useFetch` only for the routes it generates types for itself, so the paths of files without a method suffix and of `register` records are typed but not completed.

- **Instead:** write those paths out, or use `$endpointFetch`, whose path argument completes every route pattern.
- **Upstream:** a method argument for Nuxt's request type extractors, form bodies kept by the stock extractor, and path completions for the routes of the `ServerRoutes` augmentation.

## Required query and headers in Nuxt's `$fetch`

Nuxt's typed `$fetch` and `useFetch` make the options argument required only for a route whose body is required. A route whose query or headers are required takes a call without options, such as `$fetch("/api/search")` on an endpoint requiring `q`, which the server then answers with a 400. Once a `query` or `headers` option is passed, its required keys are typed.

- **Instead:** `$endpointFetch`, `useRequestEndpointFetch` and `useEndpointFetch` require the options argument wherever the query, headers or body are required.
- **Upstream:** Nuxt requiring `query` and `headers` where the route requires them, as it requires `body`.

## HEAD of a GET file in Nuxt's `$fetch`

Nuxt's request type extractors receive no method. The generated checks refuse a method file whose endpoint declares an operation nitro never routes to the file, so the one method file holding two operations is a GET file (`items.get.ts`) whose endpoint declares HEAD next to GET. The module's extractors read it by its GET operation, and Nuxt's `$fetch` types a HEAD request to the file by that operation, as fetchdts answers HEAD on every GET route. The query and headers of the endpoint's own HEAD operation are not typed there.

- **Instead:** move the endpoint to a file without a method suffix, which the module types each method on its own.
- **Upstream:** a method argument for Nuxt's request type extractors.

## One endpoint shared by several method files

Nuxt's request type extractors receive no method, so they read a method file's endpoint by every operation it declares. The generated checks therefore refuse a method file whose endpoint declares an operation nitro never routes to the file, also when the same endpoint is the default export of the method files of its other operations (`items.get.ts` and `items.delete.ts` both exporting a `{ get, delete }` endpoint). At runtime each file answers its own method, but Nuxt's `$fetch` would type each file by both operations.

- **Instead:** move the endpoint to a file without a method suffix, or give each method file an endpoint of its own operation.
- **Upstream:** a method argument for Nuxt's request type extractors.

## Error bodies of method files in Nuxt's route types

Nuxt generates the route types of a method file (`orders.post.ts`) itself. It asks the server builder, through the `server:routes` hook, which types read a handler's `body`, `query`, `headers` and `response`. The hook has no entry for the error body. The module's `ServerRoutes` augmentation adds, for each method file, a route holding only its endpoint's error bodies (400 and up, declared and implicit) as the `errorResponse` of the file's method, so `TypedServerError` reads them as it does for every other route. Two gaps remain:

- `useFetch` types its `error` as `NuxtError<unknown>` in every one of Nuxt's `UseFetch` overloads, never by `TypedServerError`.
- Nuxt's route types carry the error bodies of method files only through the module's augmentation, since the `server:routes` hook reports none.

- **Instead:** `useEndpointFetch` types `error.value.data` by the route's error responses, and `$endpointFetch.raw` with `ignoreResponseError` types `_data` per status.
- **Upstream:** an `errorResponse` entry in Nuxt's `ServerRequestTypes`, written into the route types as `response` is, and `useFetch`'s `error` typed by `TypedServerError`.

## QUERY through Nuxt's `$fetch` and `useFetch`

Nuxt's typed `$fetch` and `useFetch` accept no `QUERY` method (its method list and fetchdts 0.2.0 both lack it).

- **Instead:** use `$endpointFetch`, `useRequestEndpointFetch` or `useEndpointFetch`, which type QUERY. ofetch sends its body as [QUERY body](./ofetch.md#query-body) says.
- **Upstream:** `QUERY` in Nuxt's server route methods, and in fetchdts' `HTTPMethod`, which constrains Nuxt's accessors.

## `useFetch` options typed by another client

Nuxt's `createUseFetch` types the paths and options of the composable by a fetchdts route tree, the app's own or one passed as `routes`, so it carries the [fetchdts limits](./fetchdts.md). An add-on can add options but not retype them. The auto-imported `useEndpointFetch` is typed by the endpoint client instead, from a declaration of its own, while a composable built with `endpointClient` keeps Nuxt's typing.

- **Instead:** the auto-imported `useEndpointFetch`.
- **Upstream:** feedback for Nuxt: a `createUseFetch` signature a module can supply.

## Nuxt's own route types during `nuxt dev`

Nuxt regenerates its own `server-routes.d.ts` from its file watcher, which can run before nitro rescans the server dir. In `nuxt dev` those types can trail one route file change behind. The module's own types follow nitro's rescan.

- **Instead:** none needed for the endpoint clients. For Nuxt's `$fetch`, the next change or a restart catches up.
- **Upstream:** Nuxt regenerating `server-routes.d.ts` on nitro's `compiled` hook in dev, which nitro fires after each rescan.

## Client schemas during `nuxt dev` with webpack or rspack

The module regenerates the client schemas modules on every server rebuild of `nuxt dev`. Vite reloads them, but Nuxt's webpack and rspack builders do not reload a regenerated module of Nuxt's build dir, so the app keeps the schemas of the dev server's start.

- **Instead:** restart `nuxt dev` after changing an endpoint's input schemas.
- **Upstream:** Nuxt's webpack and rspack builders reloading the build dir's modules Nuxt regenerates, as its Vite builder does.

## Auto-imports in the client schemas with rspack

With rspack, the modules of Nuxt's build dir live under `node_modules/.virtual/`, which Nuxt's auto-import transform skips as a dependency. A name an endpoint file uses without importing it is then not defined in its client schemas: during dev a warning names it, and the schema throws at runtime. Vite and webpack auto-import it.

- **Instead:** import the name explicitly in the endpoint file, such as `import { NoteText } from "~~/shared/utils/notes"`.
- **Upstream:** Nuxt's auto-import transform reaching the modules of its build dir under rspack, as its default `imports.transform.include` does under Vite and webpack.

## `getEndpointSchemas` in a `.vue` file with `>` in a `<script>` attribute

The module finds the `<script>` blocks of a `.vue` file as Nuxt does, ending the opening tag at its first `>`. A `>` inside an attribute value, as in `generic="T extends Record<string, unknown>"`, cuts the tag short, so the block cannot be parsed and a `.vue` file using `getEndpointSchemas` fails the build.

- **Instead:** keep `>` out of the attribute, such as with a type alias: `generic="T extends Fields"`, with `type Fields = Record<string, unknown>` declared in a `<script lang="ts">` block.
- **Upstream:** Nuxt's `SFC_SCRIPT_RE` reading quoted attribute values.

## Nuxt typecheck on TypeScript 7

The library is checked with TypeScript 7 (`tsc` native). `nuxi typecheck` runs vue-tsc, which needs TypeScript's JavaScript API, and TypeScript 7.0 does not ship one. The Nuxt playgrounds alias `typescript` to `typescript-native-bridge` for it.

- **Instead:** the same alias.
- **Upstream:** vue-tsc on the native TypeScript API.
