# Nuxt

Describes Nuxt 4.7.0 and vue-tsc 3.3.14.

## Plain handlers and files without a method suffix in Nuxt's `$fetch`

Nuxt types each handler file once per method it is registered for, and a file without a method suffix as one type for every method, through extractors that receive the handler but no method. The module passes its own extractors, so a method file's endpoint is typed as it accepts its query and body. Files without a method suffix and the routes of `register` records are typed by the module's `ServerRoutes` augmentation instead, each method on its own, since one type for every method cannot describe a multi-method endpoint. Two gaps remain:

- A plain h3 handler falls back to Nuxt's stock extractors, whose body extractor drops `FormData` and `URLSearchParams` from a body union, so a form-only body is untyped.
- Nuxt offers path completions in `$fetch` and `useFetch` only for the routes it generates types for itself, so the paths of files without a method suffix and of `register` records are typed but not completed.

- **Instead:** write those paths out, or use `$endpointFetch`, whose path argument completes every route pattern.
- **Upstream:** a method argument for Nuxt's request type extractors, form bodies kept by the stock extractor, and path completions for the routes of the `ServerRoutes` augmentation.

## A method file holding a multi-method endpoint

Nuxt's extractors receive no method, so in Nuxt's `$fetch` a GET file (`items.get.ts`) whose endpoint declares HEAD next to GET is typed by the union of both operations. The generated checks refuse a method file whose endpoint declares any other method, which nitro never routes to the file.

- **Instead:** give a GET file an endpoint for GET only, or move a multi-method endpoint to a file without a method suffix. The endpoint clients type the file's own method.
- **Upstream:** a method argument for Nuxt's request type extractors.

## Error bodies of method files in Nuxt's route types

Nuxt generates the route types of a method file (`orders.post.ts`) itself. It asks the server builder, through the `server:routes` hook, which types read a handler's `body`, `query`, `headers` and `response`. The hook has no entry for the error body, so Nuxt never writes the `errorResponse` its `TypedServerError` reads, and `TypedServerError` is `unknown` for every method file. Files without a method suffix and the routes of `register` records, which the module types itself, carry their non-2xx response bodies.

- **Instead:** `useEndpointFetch` with `experimental.strictEndpointFetch` types `error.value.data` by the route's non-2xx responses, and `$endpointFetch.raw` with `ignoreResponseError` types `_data` per status.
- **Upstream:** an `errorResponse` entry in Nuxt's `ServerRequestTypes`, written into the route types as `response` is.

## QUERY through Nuxt's `$fetch` and `useFetch`

Nuxt's typed `$fetch` and `useFetch` accept no `QUERY` method (its method list and fetchdts 0.2.0 both lack it).

- **Instead:** use `$endpointFetch`, `useRequestEndpointFetch`, or `useEndpointFetch` with `experimental.strictEndpointFetch`, which type QUERY. ofetch sends its body as [Body serialization](./ofetch.md#body-serialization) says.
- **Upstream:** `QUERY` in Nuxt's server route methods, and in fetchdts' `HTTPMethod`, which constrains Nuxt's accessors.

## `useFetch` options typed by another client

Nuxt's `createUseFetch` types the paths and options of the composable by a fetchdts route tree, the app's own or one passed as `routes`, so it carries the [fetchdts limits](./fetchdts.md). An add-on can add options but not retype them. `experimental.strictEndpointFetch` types the auto-imported `useEndpointFetch` by the endpoint client instead, from a declaration of its own.

- **Instead:** `experimental.strictEndpointFetch`.
- **Upstream:** feedback for Nuxt: a `createUseFetch` signature a module can supply.

## Nuxt's own route types during `nuxt dev`

Nuxt regenerates its own `server-routes.d.ts` from its file watcher, which can run before nitro rescans the server dir. In `nuxt dev` those types can trail one route file change behind. The module's own types follow nitro's rescan.

- **Instead:** none needed for the endpoint clients. For Nuxt's `$fetch`, the next change or a restart catches up.
- **Upstream:** Nuxt regenerating `server-routes.d.ts` on nitro's `compiled` hook in dev, which nitro fires after each rescan.

## Nuxt typecheck on TypeScript 7

The library is checked with TypeScript 7 (`tsc` native). `nuxi typecheck` runs vue-tsc, which needs TypeScript's JavaScript API, and TypeScript 7.0 does not ship one. The Nuxt playgrounds alias `typescript` to `typescript-native-bridge` for it.

- **Instead:** the same alias.
- **Upstream:** vue-tsc on the native TypeScript API.
