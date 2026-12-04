# h3-route-tools

Validation, typing and OpenAPI for [h3](https://h3.dev) v2, [nitro](https://nitro.build) v3 and [Nuxt](https://nuxt.com) endpoints. You define an endpoint once with [Standard Schema](https://standardschema.dev) validators (zod, valibot, ArkType, ...). The same definition validates requests and responses at runtime, types an ofetch client and a fetchdts route tree, and generates an OpenAPI 3.2 document.

> [!NOTE]
> This is experimental. The end goal is to migrate this logic upstream, you can follow the initial proposal [here](https://github.com/h3js/h3/issues/1437).

## Install

```sh
pnpm add h3-route-tools h3
```

The other peers are optional, each needed by the entries listed:

| Peer        | Needed by                                           |
| ----------- | --------------------------------------------------- |
| `ofetch`    | `h3-route-tools/fetch`                              |
| `fetchdts`  | `h3-route-tools/fetchdts`                           |
| `nitro`     | `h3-route-tools/nitro`, the `h3-route-tools` bin    |
| `@nuxt/kit` | `h3-route-tools/nuxt` (Nuxt 4.7 or later, nitro v3) |

## Endpoints

`defineEndpoint` takes either one contract (`handler`, optionally bound to a `method`) or one definition per method (`get`, `post`, ...) under shared schemas. It returns a plain h3 handler. `defineEndpoints` registers a `{ "/path": endpoint }` record on an h3 app.

```ts
import { H3 } from "h3";
import { defineEndpoint, defineEndpoints, getEndpointInput } from "h3-route-tools";
import { z } from "zod";

const Issue = z.object({ id: z.number(), title: z.string(), createdAt: z.iso.datetime() });

const projects = defineEndpoint({
  method: "GET",

  handler: () => listProjects(),
});

const issues = defineEndpoint({
  validate: { params: z.object({ projectId: z.string().min(1) }) },

  get: {
    validate: {
      query: z.object({ status: z.enum(["open", "closed"]).optional() }),
      response: z.array(Issue),
    },
    handler: (event) => {
      const { params, query } = getEndpointInput(event);
      return listIssues(params.projectId, query.status);
    },
  },
  post: {
    validate: {
      body: z.object({ title: z.string().min(1) }),
      response: { 201: Issue, 404: z.object({ message: z.string() }) },
    },
    handler: async (event) => {
      const { params, body } = getEndpointInput(event);
      event.res.status = 201;
      return createIssue(params.projectId, await body());
    },
  },
});

export const endpoints = defineEndpoints({
  "/projects": projects,
  "/projects/:projectId/issues": issues,
});

export const app = new H3().register(endpoints);
```

- `validate.params`, `query` and `headers` are validated before the handler, and `getEndpointInput(event)` reads their OUTPUT in one call, next to a `body()` reader. `event.context.validated` holds the same values, for advanced uses.
- `validate.body` is validated when the handler reads it: `await getEndpointInput(event).body()` resolves to the OUTPUT of the schema the request's media type matched, whatever its shape. `event.req.json()`, `text()` and `formData()` resolve to the OUTPUT of a JSON, text or form body, and a text or form OUTPUT that is not a string or form fields answers `500`. Read it through these or h3's `readBody`: Nuxt's auto-imported body readers skip the validation ([why](./docs/limitations/index.md#a-validated-body-is-read-through-the-request)). An endpoint answering only GET or HEAD declares no body, raw or validated, since Fetch sends none with them. A bare schema means `application/json`. A map declares one schema per media type:

  ```ts
  body: {
    "application/json": z.object({ title: z.string() }),
    "application/merge-patch+json": z.object({ status: z.enum(["open", "closed"]) }),
    "multipart/form-data": z.object({ file: z.file() }),
  }
  ```

- `validate.headers` declares lowercase header names, such as `"x-signature"`.
- `validate.response` is a schema (status 200) or a map by status. The handler returns the schema INPUT and the OUTPUT is sent. A status takes `{ headers, body }` to validate the headers sent with it too, by lowercase name, `set-cookie` as a list. They are sent as they are. A status without `body` declares no body schema and accepts a `Response`, a `ReadableStream` or a `Blob`, not a plain value. `body: z.unknown()` accepts any body, at the cost of the handler's return type for every status, since a return is not tied to its status. `body: z.never()` accepts none. `z.null()` declares a response without body. It also declares a redirect: its body, such as the HTML note of h3's `redirect()`, is validated as `null` and sent as is:

  ```ts
  response: {
    200: { headers: z.object({ etag: z.string() }), body: Issue },
    302: { headers: z.object({ location: z.string().min(1) }), body: z.null() },
  }
  ```

  The OpenAPI document lists each header, so patch `openapi.responses[status].headers` with the lowercase name.

- In a multi-method endpoint, the top-level `validate` takes `params`, `query`, `headers`, `response` and `onError` for every method. A method's own `query`, `headers` or `onError` replaces the shared one, and its `response` statuses replace the shared ones of the same status. `body` is declared per method, other than `get` and `head`.
- `middleware` runs before the handler, on an endpoint, a method slot, or a whole record with `defineEndpoints(record, { middleware })`. A record can nest another record under its path.
- The endpoints of a nested record receive the params of their full path, so an endpoint of a record nested under `/p/:tenant` declares `tenant` in its params schema, and each params schema is checked against the full path. A record whose params schemas require keys its paths do not capture is open: `register()` refuses it until a record nests it under a prefix capturing those keys.

`raw` declares the request bodies and response statuses sent as they are, by media type, never validated. A raw request body is read with `arrayBuffer()`, `bytes()`, `blob()` or `body`, and a raw status takes a `Response` or a stream from the handler. The client types each raw status as ofetch reads its media type, next to a `validate.response`: without one, the handler's return types every status, so a call resolves to `unknown`. The OpenAPI document lists the media types, with an item schema for a sequential one when given a JSON Schema instead of `true`:

```ts
// a download, typed as a `Blob` by the client
const invoice = defineEndpoint({
  method: "GET",
  validate: { params: z.object({ id: z.string() }), response: { 404: NotFound } },
  raw: { response: { 200: { "application/pdf": true } } },

  handler: async (event) => {
    const file = await findInvoice(getEndpointInput(event).params.id);
    return new Response(file.stream(), { headers: { "content-type": "application/pdf" } });
  },
});

// an upload: any other content type answers 415
const avatar = defineEndpoint({
  method: "PUT",
  validate: { response: { 201: z.object({ size: z.number() }) } },
  raw: { body: { "image/*": true } },

  handler: async (event) => {
    event.res.status = 201;
    return { size: (await event.req.arrayBuffer()).byteLength };
  },
});

// server-sent events, a byte stream on the client
const ticks = defineEndpoint({
  method: "GET",
  validate: { response: { 404: NotFound } },
  raw: { response: { 200: { "text/event-stream": true } } },

  handler: (event) => {
    const stream = new EventStream(event);
    const timer = setInterval(() => stream.push({ event: "tick", data: String(Date.now()) }), 1000);
    stream.onClosed(() => clearInterval(timer));
    return stream;
  },
});

// one status, two forms: a plain value is validated, a stream is sent raw
const item = defineEndpoint({
  method: "GET",
  validate: { response: Item },
  raw: { response: { 200: { "application/x-ndjson": true } } },

  handler: (event) =>
    event.url.searchParams.has("ndjson")
      ? new Response(itemLines(), { headers: { "content-type": "application/x-ndjson" } })
      : { id: 1, title: "Item" },
});

// a JSON body validated next to a raw one
const imports = defineEndpoint({
  method: "POST",
  validate: { body: ImportRequest },
  raw: { body: { "application/octet-stream": true } },

  handler: async (event) =>
    event.req.headers.get("content-type") === "application/octet-stream"
      ? importBytes(await event.req.bytes())
      : importFrom(await event.req.json()),
});
```

What a request gets when it does not match:

- `400` when `params`, `query`, `headers` or the body fail their schema, with the issues in `data.issues` (`ValidationErrorWire`), and when the body cannot be read as its media type, without `data` (`InvalidBodyErrorWire`).
- The error `validate.onError` returns instead of a failed schema's `400`. Declare its status under `validate.response` to type it in the client and document it.
- `415` for a body media type the endpoint does not declare, or a body without `content-type`.
- `405` with an `Allow` header for a method the endpoint does not declare. Under nitro, a method file's route answers other methods as nitro's router does (see [the nitro limitations](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/nitro.md)).
- `500` when the handler returns a value or headers its response schemas reject, or a plain value for a status `validate.response` declares no body schema for. The issues stay on the server.

### Check access before validation

An endpoint answers a request in this order:

1. `middleware`, outermost first: the record's, then the endpoint's.
2. The method (`405`), then the method's own `middleware`.
3. The body's media type (`415`).
4. `validate.params`, `query` and `headers` (`400`).
5. The handler. The body is validated when the handler reads it, so `body()` rejects in a middleware of an endpoint with a body schema.
6. `validate.response` (`500`).

Put a check that must come before your schemas, such as a signed-in session, in `middleware`. A guest then gets `401` instead of `400` or `415`, and your schemas never run for them, database lookups in async checks included. h3's `onRequest` turns the check into a middleware:

```ts
import { HTTPError, onRequest, useSession } from "h3";
import type { H3Event } from "h3";

const useUserSession = (event: H3Event) =>
  useSession<{ userId?: number }>(event, { password: process.env.SESSION_PASSWORD! });

const signedIn = onRequest(async (event) => {
  const { data } = await useUserSession(event);
  if (!data.userId) throw HTTPError.status(401, "Unauthorized", { message: "Sign in first" });
});

const issues = defineEndpoint({
  method: "POST",
  validate: { body: z.object({ title: z.string().min(1) }) },

  middleware: [signedIn],

  handler: async (event) => {
    const { data } = await useUserSession(event);
    return createIssue(data.userId!, await getEndpointInput(event).body());
  },
});
```

- Throw to refuse the request, and return nothing to let it through. A middleware that returns a value answers with it instead of the endpoint, unvalidated. `onRequest` ignores what its function returns, so a check written with it can never answer by mistake.
- h3 unseals a session once per request: the handler's `useUserSession` reuses the session the middleware read.
- `defineEndpoints(record, { middleware: [signedIn] })` checks every endpoint of the record.

## Typed client

`createEndpointFetch` from `h3-route-tools/fetch` is an ofetch `$fetch` typed by a route map. A path is a rou3 pattern filled with `routerParams`, or a concrete path. A call is typed by the path it sends, a pattern's filled with its `routerParams`. `method`, `query`, `headers`, `body` and the response are typed by the route, the response as it arrives over the wire. A path with a hole (`` `/c/${id}` ``) is typed by every route it may reach, as rou3 tries a static segment before a dynamic one: the response by each of them, the options by all of them. `method` takes every method but `CONNECT` and `TRACE`, which Fetch refuses to send. The request goes through ofetch as given.

```ts
import type { InferRoutes } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";

import { app, endpoints } from "./app.ts";

const $fetch = createEndpointFetch<InferRoutes<typeof endpoints>>({ fetch: app.request });

const open = await $fetch("/projects/web/issues", { query: { status: "open" } });
const created = await $fetch("/projects/:projectId/issues", {
  method: "POST",
  routerParams: { projectId: "web" },
  body: { title: "Typed client" },
});
const invalid = await $fetch.raw("/projects/web/issues", {
  method: "POST",
  body: { title: "" },
  ignoreResponseError: true,
}); // invalid.status and invalid._data are typed together, per status
```

Pass `baseURL` to call a remote server, `fetch` to call an h3 app in-process, or `$fetch` to build on an existing ofetch instance. A response from status 400 up throws a `FetchError` unless `ignoreResponseError` is set, while a lower one resolves. Without a type argument, the client is typed by the `EndpointRoutes` interface, which the nitro and Nuxt modules augment.

### fetchdts

`h3-route-tools/fetchdts` projects a route map onto a [fetchdts](https://github.com/unjs/fetchdts) route tree, for clients typed by fetchdts such as Nuxt's `createUseFetch`.

```ts
import type { TypedFetchResponseBody } from "fetchdts";
import type { InferRoutes } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";

type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
type Issues = TypedFetchResponseBody<Tree, "/projects/web/issues", "GET">;
```

The tree leaves out `QUERY`, which fetchdts has no method for, and `CONNECT` and `TRACE`, which Fetch refuses to send. The routes the nitro and Nuxt modules register project the same way: `ToFetchdts<EndpointRoutes>`, with `EndpointRoutes` from `h3-route-tools/fetch`.

## OpenAPI

`h3-route-tools/openapi` generates an OpenAPI 3.2 document from the endpoints of an app. Requests are documented from the schemas' INPUT, responses from their OUTPUT, with the `400`, `415` and `500` responses the endpoints answer on their own.

Serve it from the app:

```ts
import { defineOpenAPIHandler } from "h3-route-tools/openapi";

app.get(
  "/_openapi.json",
  defineOpenAPIHandler({ document: { info: { title: "Tracker", version: "1.0.0" } } }),
);
```

Or write it at build time:

```ts
import {
  formatDiagnostics,
  generateOpenAPIDocument,
  getRouteEntries,
} from "h3-route-tools/openapi";

const { document, diagnostics } = await generateOpenAPIDocument(getRouteEntries(app), {
  document: { info: { title: "Tracker", version: "1.0.0" } },
});
if (diagnostics.length > 0) console.warn(formatDiagnostics(diagnostics));
```

- Diagnostics report what could not be documented exactly, each with a code and a severity. The `diagnostics` option changes a code's severity or turns it `off`.
- A route is documented at the path template of each route its optional syntax expands into. `toOpenAPIPaths(route)` lists them, fullest first, and `toOpenAPIPath(route)` gives the fullest.
- An `operationId` is unique across the document. The operations of the base document's `paths` keep theirs, and a generated operation repeating one is documented without it and reported as `operation-id-conflict`.
- An endpoint's `openapi` field is merged over its generated operation, or, as a function, receives it and returns the final one.
- A schema marked with the `openapiRef` metadata key (`OPENAPI_REF_KEY`) is documented once under `components.schemas`: `z.object({ ... }).meta({ openapiRef: "Issue" })`.
- zod and ArkType schemas convert natively, with converter options under `libraryOptions`. Other libraries go through the `jsonSchema` option, a converter for each vendor (`~standard.vendor`), such as valibot's `toStandardJsonSchema`. A vendor listed there converts through its converter, natively convertible schemas included.

## nitro

Add the module and write route files whose default export is an endpoint:

```ts
// nitro.config.ts
import { defineConfig } from "nitro";

export default defineConfig({
  serverDir: "./server",
  modules: ["h3-route-tools/nitro"],
  routeTools: {
    openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } },
  },
});
```

```ts
// server/routes/projects/[id].ts
import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import * as v from "valibot";

export default defineEndpoint({
  method: "GET",
  validate: { params: v.object({ id: v.pipe(v.string(), v.minLength(1)) }) },

  handler: (event) => findProject(getEndpointInput(event).params.id),
});
```

The module writes the route types to `types/` in nitro's build dir (`node_modules/.nitro/types` by default). Include them in the tsconfig, and `createEndpointFetch()` is typed by every route without a type argument:

```json
{
  "extends": "nitro/tsconfig",
  "include": ["server", "node_modules/.nitro/types"]
}
```

Next to them, `route-tools.check.ts` checks each `validate.params` schema against its file route, and that the endpoint of each method file (`notes.get.ts`) answers its method and declares no operation for a method nitro never routes to the file. A mismatch is a type error, as in a `defineEndpoints` record. A plain handler file is typed by its return for every method it serves, its request untyped. A handler module TypeScript resolves no types for, such as a JavaScript file of a package without declarations, is registered without operations, as in Nuxt's own route types.

The `routeTools` options:

- `openapi`: serves the document (`false` by default).
  - `route`: `/_openapi.json` by default.
  - `mode`: `auto` (default), `build` or `jit`. `build` prerenders a static file during `nitro build`, leaving the generator out of the server bundle. `jit` ships the generator and builds the document on the first request. `auto` is `build` for `nitro build` and `jit` for `nitro serve`. `nitro dev` always generates it on request.
  - `document`: the partial base document.
  - `diagnostics`: the severity of each diagnostic code, or `off`, as the generator takes it. `{ "undocumented-route": "warning" }` reports plain handlers.
  - `failOn`: `error` (default), `warn` or `never`, fails a build that writes a static document.
- `register`: serves `defineEndpoints` records under a route prefix.

`defineOpenAPIConfig` declares the options a nitro config cannot hold, such as functions, in an `openapi.config` file of a scan dir, `server/openapi.config.ts` for the app. Each config file merges over the ones of later scan dirs, and over the inline options, the `diagnostics` code by code and `jsonSchema` and `libraryOptions` vendor by vendor:

```ts
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { defineOpenAPIConfig } from "h3-route-tools/nitro";
import type { GenericSchema } from "valibot";

export default defineOpenAPIConfig({
  jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as GenericSchema) },
  libraryOptions: { valibot: { errorMode: "ignore" } },
});
```

`register` serves a record next to the file routes, typed and documented with them:

```ts
// nitro.config.ts
export default defineConfig({
  modules: ["h3-route-tools/nitro"],
  routeTools: { register: [{ route: "/api", handler: "./server/lib/api.ts" }] },
});
```

```ts
// server/lib/api.ts
import { defineEndpoints } from "h3-route-tools";

export default defineEndpoints({
  "/projects": projects,
  "/admin": defineEndpoints({ "/stats": stats }, { middleware: [requireAdmin] }),
});
```

The check file also checks that each `register` module exports a `defineEndpoints` record whose params schemas fit the paths under its prefix, and that no other route nitro serves takes a path of the record for a method its endpoint answers, as a file route `server/api/[id].get.ts` takes `GET /api/projects`. The document leaves such an operation out, reported as `record-shadowed`.

The `h3-route-tools nitro prepare [dir]` bin writes the route types without a build, for a typecheck in CI or a `postinstall`:

```json
{
  "scripts": {
    "typecheck": "h3-route-tools nitro prepare && tsc --noEmit"
  }
}
```

## Nuxt

The Nuxt module needs Nuxt 4.7 or later on nitro v3: declare `nitro` in the dependencies of the root `package.json`.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["h3-route-tools/nuxt"],
  routeTools: {
    openapi: { document: { info: { title: "Tracker", version: "1.0.0" } } },
  },
});
```

It types Nuxt's `$fetch` and `useFetch` from the endpoint definitions, each method of a file without a method suffix on its own, the `register` records included. Nuxt's `TypedServerError` reads the error bodies (400 and up) of every endpoint, declared and implicit (the `400`, `415` and `500` it answers on its own), method files (`orders.post.ts`) included.

It takes the nitro module's options, with `openapi.mode` either `build` (default) or `jit`, plus `autoImports`: `true` (default), `false`, or a list of names, and `experimental.clientSchemas`: `true` (default) or `false`.

The server auto-imports `defineEndpoint`, `defineEndpoints` and `getEndpointInput`:

```ts
// server/api/me.get.ts
import { getCookie } from "nitro/h3";

export default defineEndpoint({
  method: "GET",

  handler: (event) => ({ session: getCookie(event, "session") ?? null }),
});
```

To answer `401` before an endpoint validates its input, wrap a check such as nuxt-auth-utils' `requireUserSession` in an `onRequest` middleware (see [Check access before validation](#check-access-before-validation)).

The app auto-imports the endpoint clients, typed by the app's endpoints:

```vue
<script setup lang="ts">
const number = ref(1);
const { data: issue } = useEndpointFetch("/api/projects/:id/issues/:number", {
  routerParams: { id: "web", number },
});
const api = useRequestEndpointFetch();
const { data: me } = useAsyncData("me", () => api("/api/me"));
</script>
```

- `useEndpointFetch`: `useFetch` sending its requests through the endpoint client, and typed by it: a route pattern requires its `routerParams`, `QUERY` is accepted and `error.value.data` is typed by the route's error responses. The path may also be a concrete path, a ref or a getter. `routerParams` may be values, refs or getters, and a change refetches.
- `$endpointFetch`: the endpoint client over Nuxt's `$fetch`.
- `useRequestEndpointFetch()`: the endpoint client over `useRequestFetch()`, forwarding the request headers during SSR.
- `endpointClient`: a `createUseFetch` add-on for your own composables, importable from `h3-route-tools/nuxt/runtime`. Nuxt types those composables, so `routerParams` is not checked there:

  ```ts
  // app/composables/useLazyEndpointFetch.ts
  import { endpointClient } from "h3-route-tools/nuxt/runtime";

  export const useLazyEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient] });
  ```

### Client schemas

Validate a form in the browser with the same schemas your endpoint validates on the server, before sending the request:

```vue
<script setup lang="ts">
const { POST } = getEndpointSchemas("/api/issues");
const schema = POST.json;
const form = reactive({ title: "", priority: 1 });
const issues = ref<readonly { message: string }[]>([]);

async function submit() {
  const result = await schema["~standard"].validate(form);
  issues.value = result.issues ?? [];
  if (!result.issues) await $endpointFetch("/api/issues", { method: "POST", body: result.value });
}
</script>
```

`getEndpointSchemas` returns a route's input schemas by method (`GET`, `POST`, ...), each with the `params`, `query`, `headers` and `body` its endpoint validates. `json`, `formData` and `text` are the body schemas for what you send: the one the endpoint validates a plain object sent by `$fetch`, a `FormData` or a string with. Each is the schema itself, so a library's own API, such as Formisch on a valibot schema, works on it. A shortcut is missing when the endpoint answers that kind of body with `415`, or when its schema cannot be shipped (see below).

`body` holds every body schema, keyed by media type, for the media types the shortcuts don't cover, such as `application/merge-patch+json` or `application/x-www-form-urlencoded`. A body declared as a single schema is under `application/json`. `ALL` holds the schemas every method of the endpoint shares, or those of an endpoint answering every method. Pass the route's pattern as a string literal, such as `"/api/polls/:id"`: the module reads it at build time and ships only that route's schemas, without the handler or any other server code. Any other use fails the build.

The schemas run in the browser as part of your app. They can use what the endpoint file imports or declares at its top level, and the `shared/utils/` auto-imports, where you keep the schemas the app and the server share. A `server/utils/` auto-import is not available in the browser: a page calling `getEndpointSchemas` on that route fails to load, and the build warns at the call. Importing from a server route file fails the build.

A schema the module cannot read is left out, with a build warning naming the file, the line and the reason. With webpack and rspack, restart `nuxt dev` to pick up schema changes, and with rspack import shared names explicitly (see [the Nuxt limitations](./docs/limitations/nuxt.md)). The feature is experimental: `experimental.clientSchemas: false` turns it off.

## Limitations

What the library cannot type or document, and why, is listed in [docs/limitations](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/index.md).

## License

[MIT](./LICENSE) © Sandro Circi
