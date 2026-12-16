# Known limitations

h3-route-tools types and validates what h3, rou3, nitro, Nuxt, ofetch and fetchdts do, and documents it as OpenAPI, through TypeScript and schema libraries such as zod and ArkType. Where one of them cannot express something, the library documents the gap instead of patching around it, and refuses (a type error or a throw) where it cannot know what the runtime will do. These pages list those gaps, one page per upstream, and the limits of the library's own design under [Our choices](#our-choices).

Each entry says what happens, what to do instead, and, for upstream gaps, the upstream change that would close it.

## Entries

- [h3](./h3.md)
  - [A query array with one value arrives as a scalar](./h3.md#a-query-array-with-one-value-arrives-as-a-scalar)
  - [Stock clients read a string-only query](./h3.md#stock-clients-read-a-string-only-query)
  - [Route params arrive percent-encoded](./h3.md#route-params-arrive-percent-encoded)
  - [`mount()` under a param base](./h3.md#mount-under-a-param-base)
  - [`tracingPlugin` hides the endpoints](./h3.md#tracingplugin-hides-the-endpoints)
  - [Error hooks don't receive the failed request part](./h3.md#error-hooks-dont-receive-the-failed-request-part)
  - [JSON-RPC errors and batches](./h3.md#json-rpc-errors-and-batches)
  - [WebSocket peer types require `crossws`](./h3.md#websocket-peer-types-require-crossws)
- [rou3](./rou3.md)
  - [Route expansions read on rou3's public API](./rou3.md#route-expansions-read-on-rou3s-public-api)
  - [Unnamed captures after a `**` a group names](./rou3.md#unnamed-captures-after-a--a-group-names)
- [nitro](./nitro.md)
  - [Types do not follow route changes in `vite dev`](./nitro.md#types-do-not-follow-route-changes-in-vite-dev)
  - [`defineCachedHandler` hides the endpoint](./nitro.md#definecachedhandler-hides-the-endpoint)
  - [Methods a method file does not answer](./nitro.md#methods-a-method-file-does-not-answer)
  - [HEAD is typed as h3 routes it](./nitro.md#head-is-typed-as-h3-routes-it)
- [Nuxt](./nuxt.md)
  - [Plain handlers and files without a method suffix in Nuxt's `$fetch`](./nuxt.md#plain-handlers-and-files-without-a-method-suffix-in-nuxts-fetch)
  - [Required query and headers in Nuxt's `$fetch`](./nuxt.md#required-query-and-headers-in-nuxts-fetch)
  - [HEAD of a GET file in Nuxt's `$fetch`](./nuxt.md#head-of-a-get-file-in-nuxts-fetch)
  - [One endpoint shared by several method files](./nuxt.md#one-endpoint-shared-by-several-method-files)
  - [Error bodies of method files in Nuxt's route types](./nuxt.md#error-bodies-of-method-files-in-nuxts-route-types)
  - [QUERY through Nuxt's `$fetch` and `useFetch`](./nuxt.md#query-through-nuxts-fetch-and-usefetch)
  - [`useFetch` options typed by another client](./nuxt.md#usefetch-options-typed-by-another-client)
  - [Nuxt's own route types during `nuxt dev`](./nuxt.md#nuxts-own-route-types-during-nuxt-dev)
  - [Client schemas during `nuxt dev` with webpack or rspack](./nuxt.md#client-schemas-during-nuxt-dev-with-webpack-or-rspack)
  - [Auto-imports in the client schemas with rspack](./nuxt.md#auto-imports-in-the-client-schemas-with-rspack)
  - [`getEndpointSchemas` in a `.vue` file with `>` in a `<script>` attribute](./nuxt.md#getendpointschemas-in-a-vue-file-with--in-a-script-attribute)
  - [Nuxt typecheck on TypeScript 7](./nuxt.md#nuxt-typecheck-on-typescript-7)
- [ofetch](./ofetch.md)
  - [Body serialization](./ofetch.md#body-serialization)
  - [QUERY body](./ofetch.md#query-body)
  - [`undefined` and `null` header values](./ofetch.md#undefined-and-null-header-values)
- [fetchdts](./fetchdts.md)
  - [Route map parts fetchdts cannot express](./fetchdts.md#route-map-parts-fetchdts-cannot-express)
- [TypeScript](./typescript.md)
  - [Typed request headers are lowercase](./typescript.md#typed-request-headers-are-lowercase)
  - [What the client types cannot check](./typescript.md#what-the-client-types-cannot-check)
  - [The generated checks are errors](./typescript.md#the-generated-checks-are-errors)
- [Schema libraries and JSON Schema converters](./schemas.md)
  - [A schema the converter cannot represent](./schemas.md#a-schema-the-converter-cannot-represent)
  - [Schemas without native JSON Schema](./schemas.md#schemas-without-native-json-schema)
  - [Component names on transformed schemas](./schemas.md#component-names-on-transformed-schemas)
- [zod](./zod.md)
  - [Async checks run twice](./zod.md#async-checks-run-twice)
  - [A rejecting async check leaves an unhandled rejection](./zod.md#a-rejecting-async-check-leaves-an-unhandled-rejection)
  - [A coerced input is documented by its output type](./zod.md#a-coerced-input-is-documented-by-its-output-type)
- [ArkType](./arktype.md)
  - [No `default` keyword in the JSON Schema](./arktype.md#no-default-keyword-in-the-json-schema)
- [OpenAPI](./openapi.md)
  - [Route params a path template cannot express](./openapi.md#route-params-a-path-template-cannot-express)
- [Our choices](#our-choices)
  - [Concrete paths that may or may not reach a route](#concrete-paths-that-may-or-may-not-reach-a-route)
  - [A content-type the types cannot read](#a-content-type-the-types-cannot-read)
  - [Bodies are decoded as UTF-8](#bodies-are-decoded-as-utf-8)
  - [Media type keys are lowercase](#media-type-keys-are-lowercase)
  - [Errors are the platform's](#errors-are-the-platforms)
  - [A rejected JSON-RPC batch has no ID](#a-rejected-json-rpc-batch-has-no-id)
  - [Native readers bypass validation](#native-readers-bypass-validation)
  - [Defaults that change what a call resolves to](#defaults-that-change-what-a-call-resolves-to)
  - [The static document imports every handler in the prerenderer](#the-static-document-imports-every-handler-in-the-prerenderer)
  - [The JIT document imports every handler](#the-jit-document-imports-every-handler)
  - [An `openapi.config` file added during `nitro dev`](#an-openapiconfig-file-added-during-nitro-dev)
  - [An h3 app exported from a route file is documented, not typed](#an-h3-app-exported-from-a-route-file-is-documented-not-typed)
  - [An app route its nitro route reaches in part is documented whole](#an-app-route-its-nitro-route-reaches-in-part-is-documented-whole)
  - [nitro's `head: false` handler option](#nitros-head-false-handler-option)
  - [Redirects the endpoint does not declare](#redirects-the-endpoint-does-not-declare)
  - [Client schemas the extraction cannot read](#client-schemas-the-extraction-cannot-read)
  - [Client schemas leave the file's side effects out](#client-schemas-leave-the-files-side-effects-out)
  - [Client schemas run in the browser as written](#client-schemas-run-in-the-browser-as-written)

## Our choices

### Concrete paths that may or may not reach a route

Some routes match paths types cannot predict: a regex constraint (`/u/:id(\d+)`), an unnamed capture (`/n/(\d+)`), several captures or text in one segment (`/f/:name.:ext`), an escape (`\:`), or segments after a catch-all (`/**/_payload.json`). The typed client refuses a concrete path that such a route may reach, instead of guessing, with a message naming the route. The refusal is type-level only: a call that bypasses the types still sends the request. Pattern calls still work, and a pattern call of a route with an escape and no params (`/a\:b`) takes `routerParams: {}`. The fetchdts projection lands such a route on its node and leaves the match to fetchdts.

```ts
await $fetch("/u/:id(\\d+)", { routerParams: { id: 12 } }); // typed
await $fetch("/u/12"); // type error: '/u/12' may or may not match '/u/:id(\d+)': call the route with routerParams
```

### A content-type the types cannot read

The typed client checks a call's `content-type` as fetch and h3 read it: the media type before its parameters, in any case and trimmed, under any spelling of the header name, routed to one of the media types the route declares. The types can only read a literal. A `content-type` typed `string` or as a template, such as `` `text/${string}` ``, is refused, since the types can't know the media type it holds. A `Headers` instance carries no types for its values: it is accepted where the route requires no `content-type`, and its `content-type` reaches h3 unchecked. A `Blob` doesn't carry its `type` in its type either, so a `Blob` body needs its `content-type` set in the call, even when fetch would send the `Blob`'s own.

```ts
const type: string = "text/csv";
await $fetch("/reports", { method: "POST", headers: { "content-type": type }, body: csv }); // type error
await $fetch("/notes", {
  method: "POST",
  headers: new Headers({ "content-type": "text/plain" }),
  body: { text: "a" },
}); // 415
```

- **Instead:** pass the `content-type` as a literal in a headers record, or cast a value you checked, such as `type as "text/csv"`. Set a `Blob`'s `content-type` in the call.

### Bodies are decoded as UTF-8

Bodies are decoded as UTF-8, as `Request.text()` and `json()` do, which mirrors h3 and the Fetch spec. A `charset` parameter in `content-type` is not used to decode.

### Media type keys are lowercase

Media types are case-insensitive, and h3 reads a request's `content-type` lowercase. A media type key of `validate.body`, `raw.body` or `raw.response` is declared lowercase, so the endpoint, its client, its OpenAPI document and the Nuxt client schemas spell it one way. `defineEndpoint` refuses another case, as a type error and a `TypeError`.

- **Instead:** write `application/json`, not `Application/JSON`.

### Errors are the platform's

The library throws what its upstreams throw, as `fetch()`, h3, ofetch, nitro and Nuxt do: a `TypeError` for a misuse (an endpoint definition, a client call, a wrong option or two options that cannot go together), an `Error` for a setup the module cannot run in (a `register` handler that does not resolve, nitro v2 under Nuxt) or a failed build step, and h3's `HTTPError` for a refused request. A `JSONRPCError` is a deliberate error inside a JSON-RPC reply, not an HTTP error. A misuse names what it found and the remedy in its message, and an error re-thrown from an upstream carries it as `cause`.

- **Instead:** tell a failed request apart with `instanceof FetchError` (ofetch) or `HTTPError.isError` (h3).

### A rejected JSON-RPC batch has no ID

`maxBatchSize` limits entries in one array, not bytes, connections or concurrent work. The default is `Infinity`. When a batch exceeds a configured limit, the endpoint doesn't run any calls. It returns one error with `id: null`, not one per request. A batch of only notifications still gets no reply.

JSON-RPC assigns IDs to calls, not batches. A client waiting for individual IDs can't match this error to them. Over WebSocket it can't even tell which of multiple pending batches failed. The connection stays open.

- **Instead:** agree on a batch limit with clients, split larger batches before sending, and set client timeouts. Configure payload limits separately on the HTTP server and WebSocket adapter.

### Native readers bypass validation

Neither `event.req` nor h3's or Nuxt's body readers run the endpoint's parser or schema. A native read can consume the stream before the validated reader gets to it. Cloning a large upload can buffer the entire body for the slower reader.

Without `Content-Type`, a nonzero `Content-Length` or a `Transfer-Encoding` gets a `415` before endpoint middleware runs. With neither header the stream might be empty. The validated reader rejects the first bytes with `415`, or validates `undefined` if the stream ends empty. Native readers don't check those bytes.

- **Instead:** use `await event.validated.body()` in endpoint middleware or the handler. To verify the original bytes, supply a `parse(req, event)` alongside the schema. For a raw upload that always requires a media type, require the header before consuming the stream.

### Defaults that change what a call resolves to

`createEndpointFetch` refuses `ignoreResponseError`, `responseType` and `parseResponse` as defaults (a `TypeError`), and `parseResponse` per call, since the types follow each call's options. A `$fetch` instance passed to it can still carry them as its own defaults, which the types do not follow.

- **Instead:** set `ignoreResponseError` and `responseType` per call.

### The static document imports every handler in the prerenderer

With `openapi.mode: "build"`, and with the default `"auto"` under `nitro build`, the document route is prerendered. Its handler imports every handler module, inside nitro's Node prerenderer. A module that fails to import there, for example one that reads a platform binding or a missing env var at import time, is reported as `load-failed`. That fails the build under `failOn: "error"` or `"warn"`.

- **Instead:** read platform bindings inside the handler, or use `mode: "jit"` (see [The JIT document imports every handler](#the-jit-document-imports-every-handler)), or `failOn: "never"`.

### The JIT document imports every handler

With `openapi.mode: "jit"`, the first document request imports every handler module, running its top-level code, and the document is built from them.

- **Instead:** `mode: "build"` to prerender the document during the build (see [The static document imports every handler in the prerenderer](#the-static-document-imports-every-handler-in-the-prerenderer)).

### An `openapi.config` file added during `nitro dev`

The module looks for `openapi.config` files in the scan dirs when it is set up. A config file created while the dev server runs is used after a restart.

- **Instead:** restart the dev server.

### An h3 app exported from a route file is documented, not typed

A route file whose default export is an h3 app is documented with the app routes its nitro route reaches, but its nitro route is typed as registered only, without operations: an `H3` instance carries no route types.

- **Instead:** export a `defineEndpoints` record and serve it with `routeTools.register`.

### An app route its nitro route reaches in part is documented whole

The document lists an app route when its nitro route matches the app route's pattern as a path. An app route `/api/**` under a nitro route `/api/:id` is documented as `/api/**`, while only the one-segment paths under `/api` reach it.

- **Instead:** keep the app routes within the paths their nitro route matches.

### nitro's `head: false` handler option

nitro serves HEAD by a GET route unless its handler sets `head: false`, which only the `handlers` option can set. The route types, the generated checks and the document read every GET route as serving HEAD, so a HEAD call is typed and documented by a route nitro sends past.

- **Instead:** leave `head` unset, and give the endpoint its own `head` operation where HEAD must answer differently from GET.

### Redirects the endpoint does not declare

The client, fetchdts and Nuxt types treat an operation as redirecting only when it declares a `301`, `302`, `303`, `307` or `308`. A redirect from elsewhere (a proxy sending HTTP to HTTPS, a trailing-slash rule) reaches the target as the declared operation's response, and is typed as one. nitro's in-process fetch, which Nuxt's `$fetch` and `useFetch` use during SSR, never follows a redirect by design, so the same call resolves to the redirect itself during SSR and to its target in the browser.

- **Instead:** declare the redirect statuses an operation answers, and read `redirected` on the client's `raw` response.

### Client schemas the extraction cannot read

The Nuxt module reads the input schemas from the endpoint file's source, without running it. It reads a default export that is a `defineEndpoint` or `defineEndpoints` call, or a top-level identifier bound to one, with a `validate` (and for a record, each path) written as an object literal, or as a top-level `const` the file never reassigns bound to one. It leaves a schema out with a build warning when:

- `validate` is imported, or has a spread or a computed key, which also leaves out the shared `query` and `headers` of a method whose own `validate` is one
- a `body` map has a spread or a computed key
- the schema or a declaration it references awaits at the top level, imports with `import()`, or references a class or a binding the file reassigns

A `body` shortcut (`json`, `formData`, `text`) whose schema is left out is left out too. A `body` map with a key it cannot read gets no shortcut at all, as that key may be the one the server picks: its other schemas stay under `body`.

A type a schema references with a labelled tuple member (`[session: string]`) reads the label as a value reference, as oxc-walker does: the schema keeps the import or top-level declaration of the same name, or, without one, gets a dev check for it as a name the file does not import.

An endpoint it cannot read at all still serves its route, with no schemas: `getEndpointSchemas` warns at the call, and the methods it serves have none. A record whose paths it cannot read, such as one imported from another file, fails the build at a call for any path under it, as the extraction cannot know whether the record serves it.

- **Instead:** write `validate` inline or in a top-level `const` of the endpoint file, declare the schemas it references at the top level of the file or in `shared/`, and import what they use explicitly. Define a record's endpoints and nested records in the record's own file.
- **Instead:** name a tuple member's label apart from the file's imports and top-level declarations, or leave it unlabelled.
- **Upstream:** oxc-walker's `isReferenceIdentifier` leaving tuple labels out of value references.

### Client schemas leave the file's side effects out

A client schema keeps only the imports and top-level declarations its expression references. A side-effect import (`import "@valibot/i18n/de"`), a top-level call (`v.setGlobalConfig({ lang: "de" })`) or a property assignment (`Body.meta = ...`) of the endpoint file does not reach the client, so the client schema validates without it.

- **Instead:** repeat the setup in the app, such as in a plugin.

### Client schemas run in the browser as written

The client schemas modules are ordinary app code, which the builder and Nuxt build as every module of Nuxt's build dir. Each import a schema needs is kept as written, a relative one made absolute, and resolves as the app resolves it. A name the endpoint file uses without importing it gets the app's auto-import of that name (not with rspack, see [Auto-imports in the client schemas with rspack](./nuxt.md#auto-imports-in-the-client-schemas-with-rspack)), else the browser's global. Both then mean what they mean in the app, not on the server:

- a direct import from a generated schema module into the app's or a layer's server directory, including `server/utils/`, fails the client build. The check covers paths and Nuxt aliases such as `#server`. It doesn't follow imports through a shared module or a package. Those dependencies can ship to the browser, even when the schema uses only one of their exports
- `#imports` and nitro's runtime config resolve to the app's, and nitro's other runtime subpaths, such as `nitro/database`, to nitro's stubs, which warn and throw in the browser
- a Node.js built-in is Vite's browser stub, which warns on use during dev and is empty in production. Webpack and rspack fail the build on it
- a package is the copy the app resolves
- a `shared/utils` auto-import is the same module on both sides
- a composable both sides auto-import, such as `useRuntimeConfig`, is the app's, so it reads only the public runtime config
- a server-only auto-import or global, such as a `server/utils` export, `process` or `Buffer`, is not defined in the browser, so reading it throws, as the same code would in a component. A use at the top level of the schemas throws when their module loads, so a page using that route's schemas fails to load. A use inside a function, such as a refinement, throws when the schema validates. A server auto-import gets a build warning at each `getEndpointSchemas` call of the route, and during dev the console names any such name. `nuxi typecheck` does not catch it: Nuxt types the server auto-imports in the app too

- **Instead:** keep the input schemas to values the browser has, import what they use from `shared/`, and validate the rest in the handler.
