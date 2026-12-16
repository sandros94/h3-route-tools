# h3-route-tools

Validation, typing and OpenAPI for [h3](https://h3.dev) v2, [nitro](https://nitro.build) v3 and [Nuxt](https://nuxt.com) endpoints. You describe an endpoint once, with schemas from any [Standard Schema](https://standardschema.dev) library such as zod, valibot or ArkType. From that one definition, the endpoint validates its requests and responses, a client calling it gets its types, and an OpenAPI 3.2 document describes it.

> [!NOTE]
> h3-route-tools is experimental. We use it to try out [proposed changes to h3](https://github.com/h3js/h3/issues/1437) in real applications and refine them before they land upstream. One goal is a clean separation between HTTP transport and application data. For example, a route parameter can stay a string for the router while the handler gets a number from its schema.

## Contents

- [Quick start](#quick-start)
  - [Define your endpoints](#define-your-endpoints)
  - [Call them with types](#call-them-with-types)
  - [Read the OpenAPI document](#read-the-openapi-document)
- [Installation](#installation)
- [Endpoints](#endpoints)
  - [Validate the params, query and headers](#validate-the-params-query-and-headers)
  - [Read the request body](#read-the-request-body)
  - [Validate the response](#validate-the-response)
  - [Share schemas between methods](#share-schemas-between-methods)
  - [Group endpoints under paths](#group-endpoints-under-paths)
  - [Send raw bodies and streams](#send-raw-bodies-and-streams)
  - [Errors an endpoint answers on its own](#errors-an-endpoint-answers-on-its-own)
  - [Check access before validation](#check-access-before-validation)
  - [Report errors with their request](#report-errors-with-their-request)
- [JSON-RPC endpoints](#json-rpc-endpoints)
- [Typed client](#typed-client)
  - [Type a fetchdts client](#type-a-fetchdts-client)
- [OpenAPI](#openapi)
  - [What the document holds](#what-the-document-holds)
  - [Customize the document](#customize-the-document)
- [nitro](#nitro)
  - [Type the routes](#type-the-routes)
  - [Module options](#module-options)
  - [Serve a record next to file routes](#serve-a-record-next-to-file-routes)
- [Nuxt](#nuxt)
  - [Write server endpoints](#write-server-endpoints)
  - [Call endpoints from the app](#call-endpoints-from-the-app)
  - [Validate forms with the endpoint's schemas](#validate-forms-with-the-endpoints-schemas)
- [Limitations](#limitations)

## Quick start

This walkthrough builds a small h3 app with zod, calls it from a typed client and serves its OpenAPI document. For a nitro or Nuxt app, install the package the same way, then follow [nitro](#nitro) or [Nuxt](#nuxt).

```sh
pnpm add h3-route-tools h3 zod ofetch
```

`ofetch` is needed only by the typed client. Any Standard Schema library works in place of zod.

### Define your endpoints

An endpoint declares the schemas of its request and its responses next to its handler. This server answers `GET /issues` with the list of issues and `POST /issues` with a new one:

```ts
// server.ts
import { H3, serve } from "h3";
import { defineEndpoint, defineEndpoints, getEndpointInput } from "h3-route-tools";
import { defineOpenAPIHandler } from "h3-route-tools/openapi";
import { z } from "zod";

const Issue = z.object({ id: z.number(), title: z.string(), status: z.enum(["open", "closed"]) });
type Issue = z.infer<typeof Issue>;

const issues: Issue[] = [];

export const endpoints = defineEndpoints({
  "/issues": defineEndpoint({
    get: {
      validate: {
        query: z.object({ status: z.enum(["open", "closed"]).optional() }),
        response: z.array(Issue),
      },
      handler: (event) => {
        const { status } = getEndpointInput(event).query;

        return status ? issues.filter((issue) => issue.status === status) : issues;
      },
    },
    post: {
      validate: {
        body: z.object({ title: z.string().trim().min(1) }),
        response: { 201: Issue },
      },
      handler: async (event) => {
        const { title } = await event.validated.body();

        const issue: Issue = { id: issues.length + 1, title, status: "open" };
        issues.push(issue);
        event.res.status = 201;

        return issue;
      },
    },
  }),
});

const app = new H3()
  .register(endpoints)
  .get(
    "/_openapi.json",
    defineOpenAPIHandler({ document: { info: { title: "Issues", version: "1.0.0" } } }),
  );

serve(app, { port: 3000 });
```

Each method of the endpoint has its own schemas under `validate` and its own `handler`:

- A failed query check answers `400` before the handler runs. A failed body check answers `400` when the handler calls `await event.validated.body()`.
- The handler reads the query from `getEndpointInput(event).query` and gets an already trimmed `title` from the body reader.
- `response` checks what the handler returns, for each status. A value the schema refuses answers `500`, and the issues stay on the server.

`defineEndpoints` maps each path to its endpoint, and `register` adds them all to the app.

### Call them with types

The client takes its types from the server's definitions, so a change on the server shows up as a type error in the client:

```ts
// client.ts
import type { InferRoutes } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";

import type { endpoints } from "./server.ts";

const $fetch = createEndpointFetch<InferRoutes<typeof endpoints>>({
  baseURL: "http://localhost:3000",
});

const created = await $fetch("/issues", { method: "POST", body: { title: "Write the docs" } });
const openIssues = await $fetch("/issues", { query: { status: "open" } });
```

`created` is typed as one issue and `openIssues` as a list of them. TypeScript refuses a call without a `title`, or with a `status` the query schema doesn't allow.

### Read the OpenAPI document

`GET /_openapi.json` answers with an OpenAPI 3.2 document of every endpoint on the app: the query, the body and each response status, plus the `400`, `415`, `422` and `500` responses an endpoint answers on its own. Tools such as Swagger UI or Scalar render it as interactive docs.

## Installation

`h3` is the only required peer. Each optional peer is needed by the entries listed next to it:

| Peer        | Needed by                                           |
| ----------- | --------------------------------------------------- |
| `ofetch`    | `h3-route-tools/fetch`                              |
| `fetchdts`  | `h3-route-tools/fetchdts`                           |
| `nitro`     | `h3-route-tools/nitro`, the `h3-route-tools` bin    |
| `@nuxt/kit` | `h3-route-tools/nuxt` (Nuxt 4.7 or later, nitro v3) |

`h3-route-tools/nuxt` also needs `clickable-path`, `impound`, `magic-string`, `oxc-walker`, `rolldown` and `unplugin`, which Nuxt ships.

## Endpoints

`defineEndpoint` takes one contract, a `handler` optionally bound to a `method`, or one definition per method (`get`, `post`, …) under shared schemas. It returns a plain h3 handler. `defineEndpoints` maps paths to endpoints, as a record an h3 app registers.

The examples in this reference build on this app, where names such as `listIssues` stand for your own code:

```ts
// app.ts
import { H3 } from "h3";
import { defineEndpoint, defineEndpoints, getEndpointInput } from "h3-route-tools";
import { z } from "zod";

const Issue = z.object({ id: z.number(), title: z.string(), createdAt: z.iso.datetime() });

const NotFound = z.object({ message: z.string() });

export const endpoints = defineEndpoints({
  "/projects": defineEndpoint({
    method: "GET",

    handler: () => listProjects(),
  }),
  "/projects/:projectId/issues": defineEndpoint({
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
        response: { 201: Issue, 404: NotFound },
      },
      handler: async (event) => {
        const { params, body } = getEndpointInput(event);

        const issue = await createIssue(params.projectId, await body());
        event.res.status = 201;

        return issue;
      },
    },
  }),
});

export const app = new H3().register(endpoints);
```

A schema's _input_ is the value it accepts, and its _output_ the value it returns, after its defaults and transforms. Handlers read outputs, and the OpenAPI document describes requests by their schemas' input and responses by their output.

### Validate the params, query and headers

`validate.params`, `query` and `headers` run before endpoint middleware and the handler. Read their outputs on `event.validated`. Only the parts you declare are present. `validate.headers` takes lowercase header names, such as `"x-signature"`.

`getEndpointInput(event)` combines these outputs with h3's values for parts without a schema. `decodeParams: true` decodes params once for the schema or the helper. The router's `event.context.params`, URL and request headers keep their original values.

Migrating from `0.3`? Replace `event.context.validated` with `event.validated`. For reusable callbacks, `ValidatedEvent<{ params: { id: number } }>` describes the output they need. `ValidatedOutput<typeof validate>` derives the output from schemas.

### Read the request body

Call `await event.validated.body()` for the output of the matched schema. With a body schema, `getEndpointInput(event).body()` is the same reader. Destructuring `const { body } = event.validated` reads nothing. The first call reads the current request. Middleware and the handler share one promise, even on failure. If nobody calls it, the body isn't validated.

**Migrating from `0.3`:** replace `event.req.json()`, `text()`, `formData()` and `readBody(event)` with `await event.validated.body()` wherever you rely on validation. Native readers bypass the endpoint schema and consume the stream. Reading the request first can leave nothing for validation. Without a body schema, the helper's `body()` uses h3's `readBody(event)`.

A bare schema means `application/json`. A map declares one schema per media type:

```ts
body: {
  "application/json": z.object({ title: z.string() }),
  "application/merge-patch+json": z.object({ status: z.enum(["open", "closed"]) }),
  "multipart/form-data": z.object({ file: z.file() }),
}
```

A key is a lowercase media type without parameters, or a range: `text/*` or `*/*`. A `*` anywhere else is part of the media type, as h3 matches it, so `application/*+json` takes only a request sent as `application/*+json`.

An endpoint answering only GET or HEAD declares no body, raw or validated, since Fetch sends none with them.

To verify a webhook before parsing its JSON, give that media type a parser:

```ts
import type { BodyParser } from "h3-route-tools";

const parseWebhook: BodyParser = async (req, event) => {
  const bytes = await req.arrayBuffer();
  await verifySignature(bytes, req.headers.get("x-signature"), event);
  return JSON.parse(new TextDecoder().decode(bytes));
};

const webhook = defineEndpoint({
  method: "POST",
  validate: { body: { "application/json": { schema: Webhook, parse: parseWebhook } } },

  handler: async (event) => processWebhook(await event.validated.body()),
});
```

`parse(req, event)` receives the native request and the original h3 event, without `validated`. The endpoint neither buffers nor clones the request for you. The parser can read a stream instead. Its return value always goes through the schema. `BodyParser` returns `unknown` by default. Use `BodyParser<z.input<typeof Webhook>>` to check a parser's return type too.

The client and OpenAPI use the schema's input. A parser doesn't teach the client how to serialize a custom format. Describe what callers send, not an intermediate value only the server sees.

### Validate the response

`validate.response` is a schema, for status `200`, or a map by status. The handler returns the schema's input and the output is sent.

```ts
response: {
  200: { headers: z.object({ etag: z.string() }), body: Issue },
  302: { headers: z.object({ location: z.string().min(1) }) },
}
```

- A status takes `{ headers, body }` to validate the headers sent with it too, by lowercase name, with `set-cookie` as a list. The headers are sent as they are. The OpenAPI document lists each one, so patch it through `openapi.responses[status].headers` under its lowercase name.
- A status without `body` declares no body schema, and accepts a `Response`, a `ReadableStream` or a `Blob` from the handler, not a plain value. A redirect is declared by its headers alone, so `redirect()` and `Response.redirect()` are accepted.
- `body: z.unknown()` accepts any body, at the cost of the handler's return type for every status, since a return isn't tied to its status. `body: z.never()` accepts none, and `z.null()` declares a response without a body.

### Share schemas between methods

In an endpoint with several methods, the top-level `validate` takes `params`, `query`, `headers`, `response` and `onError` for every method. A method's own `query`, `headers` or `onError` replaces the shared one, and its `response` statuses replace the shared ones with the same status. `body` is declared per method, other than `get` and `head`.

### Group endpoints under paths

A record can nest another record under its path, and `middleware` runs before the handler of an endpoint, a method, or a whole record:

```ts
const api = defineEndpoints({
  "/projects": projects,
  "/admin": defineEndpoints({ "/stats": stats }, { middleware: [requireAdmin] }),
});
```

The endpoints of a nested record receive the params of their full path. An endpoint of a record nested under `/p/:tenant` declares `tenant` in its params schema, and each params schema is checked against its full path. A record whose params schemas require keys its paths don't capture is _open_: registering it with `register()` is a type error until a record nests it under a prefix capturing those keys.

### Send raw bodies and streams

`raw` declares the request bodies and the response statuses sent as they are, by media type, never validated. The handler reads a raw request body with `arrayBuffer()`, `bytes()`, `blob()` or `body`, and returns a `Response` or a stream for a raw status. The client types each raw status as ofetch reads its media type, next to a `validate.response`: without one, the handler's return types every status, so a call resolves to `unknown`. The OpenAPI document lists the media types, with an item schema for a sequential one when you give a JSON Schema instead of `true`.

A download, typed as a `Blob` by the client:

```ts
const invoice = defineEndpoint({
  method: "GET",
  validate: { params: z.object({ id: z.string() }), response: { 404: NotFound } },
  raw: { response: { 200: { "application/pdf": true } } },

  handler: async (event) => {
    const file = await findInvoice(getEndpointInput(event).params.id);

    return new Response(file.stream(), { headers: { "content-type": "application/pdf" } });
  },
});
```

An upload, where any other content type answers `415`:

```ts
const avatar = defineEndpoint({
  method: "PUT",
  validate: { response: { 201: z.object({ size: z.number() }) } },
  raw: { body: { "image/*": true } },

  handler: async (event) => {
    const image = await event.req.arrayBuffer();

    event.res.status = 201;

    return { size: image.byteLength };
  },
});
```

Server-sent events, a byte stream on the client:

```ts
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
```

One status in two forms, where a plain value is validated and a stream is sent raw:

```ts
const item = defineEndpoint({
  method: "GET",
  validate: { response: Item },
  raw: { response: { 200: { "application/x-ndjson": true } } },

  handler: (event) =>
    event.url.searchParams.has("ndjson")
      ? new Response(itemLines(), { headers: { "content-type": "application/x-ndjson" } })
      : { id: 1, title: "Item" },
});
```

A JSON body validated next to a raw one:

```ts
const imports = defineEndpoint({
  method: "POST",
  validate: { body: ImportRequest },
  raw: { body: { "application/octet-stream": true } },

  handler: async (event) =>
    event.req.headers.get("content-type") === "application/octet-stream"
      ? importBytes(await event.req.bytes())
      : importFrom(await event.validated.body()),
});
```

### Errors an endpoint answers on its own

A request that doesn't match its endpoint gets:

- `400` when `params`, `query`, `headers` or the body fail their schema, with the issues in `data.issues` (`ValidationErrorWire`), and when the body can't be read as its media type, without `data` (`InvalidBodyErrorWire`).
- `validate.onError({ source, issues })` can return an `HTTPError` or choose `status`, `statusText`, `message`, `headers`, `data` and top-level `body` fields. `source` names the failed request part. `_source` is deprecated. Declare a custom status under `validate.response` to type it in the client and document it.
- `415` for an undeclared body media type or an announced body without `content-type`. The validated reader also rejects [unannounced bytes](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/index.md#native-readers-bypass-validation).
- `422` for a `content-type` that isn't a media type, such as `json`.
- `405` with an `Allow` header for a method the endpoint doesn't declare. Under nitro, a method file's route answers other methods as nitro's router does (see [the nitro limitations](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/nitro.md)).
- `500` when the handler returns a value or headers its response schemas refuse, or a plain value for a status without a body schema. The issues stay on the server.

`validate.onError` runs only for issues a request schema reports, not exceptions. Synchronous schemas report issues immediately. Issues can contain input values. Return only the details you want to share.

Throw an `HTTPError` to choose a status and headers. An ordinary `Error` from an endpoint handler, middleware, parser, schema or validation hook becomes an unhandled `500`, even if it carries a status or headers. Throwing a number selects a status in handlers and middleware, but counts as an unhandled failure in parsers, schemas and validation hooks.

These rules apply to endpoints, not plain h3 routes. They follow the proposals for [custom validation errors](https://github.com/h3js/h3/pull/1730), [unhandled errors](https://github.com/h3js/h3/pull/1731) and [synchronous validation](https://github.com/h3js/h3/pull/1732).

### Check access before validation

An endpoint answers a request in this order:

1. The method (`405`) and the body's media type (`415` or `422`).
2. `validate.params`, `query` and `headers` (`400`).
3. Endpoint middleware, outermost record first, then the endpoint's, then the selected method's.
4. The handler.
5. `validate.response` (`500`).

Middleware can now authorize with `event.validated.params.id`. It shares the handler's lazy `body()` reader. Shared middleware sees a union of the operations it serves. Check `"body" in event.validated` when only some methods declare one.

To authenticate before any of these checks, register middleware on the h3 app. A guest then gets `401` before `400` or `415`:

```ts
import { H3, HTTPError, onRequest, useSession } from "h3";
import type { H3Event } from "h3";

const signedIn = onRequest(async (event) => {
  const { data } = await useUserSession(event);

  if (!data.userId) throw HTTPError.status(401, "Unauthorized", { message: "Sign in first" });
});

const issues = defineEndpoint({
  method: "POST",
  validate: { body: z.object({ title: z.string().min(1) }) },

  handler: async (event) => {
    const { data } = await useUserSession(event);

    return createIssue(data.userId!, await event.validated.body());
  },
});

const app = new H3().use("/issues", signedIn).post("/issues", issues);

function useUserSession(event: H3Event) {
  return useSession<{ userId?: number }>(event, { password: process.env.SESSION_PASSWORD! });
}
```

- A middleware throws to refuse the request, and returns nothing to let it through. One that returns a value answers with it instead of the endpoint, unvalidated. `onRequest` ignores what its function returns, so a check written with it never answers by mistake.
- h3 unseals a session once per request: the handler's `useUserSession` reuses the session the middleware read.
- `defineEndpoints(record, { middleware: [signedIn] })` checks every endpoint of the record **after** non-body validation.

### Report errors with their request

Use `validate.onError` to choose what the client sees. Use `getValidationFailure(event, error)` in an h3 or nitro error hook to read the original schema issues on the server. For example, you can return a localized message with `data: null` and still count which fields failed. The helper doesn't change the response. By default, request validation still sends `data.issues` to the client.

The helper returns a `ValidationFailure` for the event and error you pass in:

- A request failure has `issues` and a `source` of `"params"`, `"query"`, `"headers"` or `"body"`.
- A response failure has `issues`, `source: "response"`, `part` (`"body"` or `"headers"`) and `status` (the status the endpoint tried to send before validation failed with `500`).

Pass the error itself, not its `cause`. Other errors return `undefined`, including malformed JSON, exceptions thrown by a schema and errors from [plain h3 handlers](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/h3.md#error-hooks-dont-receive-the-failed-request-part).

When an endpoint wraps an ordinary `Error`, the hook can inspect the original at `error.cause`. The `HTTPError` also keeps its `message`, `data` and `body` for reporting. The default production response hides them. Check for sensitive values before logging them.

h3's `onError` middleware catches errors thrown downstream. An `Error` returned instead of thrown reaches the app's `onError` hook, but not this middleware. Send the report through `event.waitUntil`: the response doesn't wait for it, and serverless runtimes such as Cloudflare Workers keep the request alive until it's sent.

```ts
import { onError } from "h3";
import { getValidationFailure } from "h3-route-tools";

const reportErrors = onError((error, event) => {
  const failure = getValidationFailure(event, error);

  event.waitUntil(
    reportError({
      method: event.req.method,
      path: event.url.pathname,
      status: error.status,
      unhandled: error.unhandled,
      source: failure?.source,
      issueCount: failure?.issues.length,
    }),
  );
});
```

The function returns nothing, so h3 answers with the error as before. A function that returns a value answers with that value instead. Register the middleware where the reports should start:

- `middleware: [reportErrors]` reports errors downstream of that middleware, including lazy body reads, the handler and response validation.
- `defineEndpoints(record, { middleware: [reportErrors] })` does the same for every endpoint in the record. Neither sees failures before endpoint middleware runs.
- `app.use(reportErrors)` also catches errors thrown before endpoint middleware runs and the `404` of an unknown path.

Under nitro, report from the `error` hook of a plugin instead. nitro calls it for every error of the app and keeps the request alive until the hook settles, so the hook can `await`:

```ts
// server/plugins/report-errors.ts
import { HTTPError } from "h3";
import { getValidationFailure } from "h3-route-tools";
import { definePlugin } from "nitro";

export default definePlugin((nitroApp) => {
  nitroApp.hooks.hook("error", async (error, { event }) => {
    if (!event) return;

    const failure = getValidationFailure(event, error);
    await reportError({
      method: event.req.method,
      path: new URL(event.req.url).pathname,
      status: HTTPError.isError(error) ? error.status : 500,
      unhandled: HTTPError.isError(error) ? error.unhandled : true,
      source: failure?.source,
      responsePart: failure?.source === "response" ? failure.part : undefined,
    });
  });
});
```

- The hook also runs without `event`, for errors outside a request such as a plugin failing at startup.
- `event` is typed as h3's `HTTPEvent`, which holds only the request. At runtime it's the app's `H3Event`: narrow it with h3's `isEvent(event)` to read `event.context`, such as a database client a middleware stored there.
- To change the error response itself, use nitro's `errorHandler` option.

To trace errors with the rest of the request, turn on h3's tracing: `tracingChannel: { h3: true }` in the nitro config, or `new H3({ plugins: [tracingPlugin()] })` with `tracingPlugin` from `h3/tracing`. Each handler and middleware then runs inside the `h3.request` channel of `node:diagnostics_channel`, and one that fails publishes an `error` event with its `event` and `error` for your tracer to record. On an h3 app, the plugin hides the endpoints from the OpenAPI document (see [what to do instead](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/h3.md#tracingplugin-hides-the-endpoints)).

## JSON-RPC endpoints

`defineJSONRPCEndpoint(definition, options?)` serves [JSON-RPC 2.0](https://www.jsonrpc.org/specification) over HTTP by default. Choose WebSocket with `{ transport: "websocket" }`. The keys in `methods` name the calls. Write a method inline or use `defineJSONRPCMethod` to share one across endpoints.

```ts
import { H3 } from "h3";
import { defineJSONRPCEndpoint, defineJSONRPCMethod, JSONRPCError } from "h3-route-tools/json-rpc";
import type { InferJSONRPCMethods } from "h3-route-tools/json-rpc";
import { z } from "zod";

const ping = defineJSONRPCMethod({ handler: () => "pong" });
const http = defineJSONRPCEndpoint({
  methods: {
    ping,
    "issues.url": {
      validate: {
        params: z.object({ id: z.string().regex(/^\d+$/) }).transform(({ id }) => Number(id)),
        result: z.instanceof(URL).transform((url) => url.href),
      },
      handler({ params }, event) {
        if (params === 0) return new JSONRPCError({ code: 1001, message: "No issue zero" });
        return new URL(`/issues/${params}`, event.url);
      },
    },
  },
});

const socket = defineJSONRPCEndpoint(
  {
    methods: {
      ping,
      connection: { handler: (_call, peer) => peer.id },
    },
    onError({ method, source }, peer) {
      console.error(peer.id, method, source);
    },
  },
  { transport: "websocket", maxBatchSize: 10 },
);

export const app = new H3().post("/rpc", http).get("/ws", socket);
export type Methods = InferJSONRPCMethods<typeof http>;
export type SocketMethods = InferJSONRPCMethods<typeof socket>;
// Methods["issues.url"] is { params: { id: string }, result: string }
```

Send `{ "jsonrpc": "2.0", "id": 1, "method": "issues.url", "params": { "id": "007" } }` to `/rpc`. The handler receives `7` and returns a `URL`. The result schema produces the string the client receives. Import `Methods` as a type in your own client. `InferJSONRPCMethods` also accepts the original method map.

### Calls and middleware

`handler(call, context)` and `middleware(call, context, next)` receive the HTTP `H3Event` or the `WebSocketPeer`. Omit the context argument in a reusable handler that needs neither. Annotate it to restrict a reusable method to one transport.

1. `options.middleware` runs on the h3 route, once per HTTP request or WebSocket upgrade. Authenticate here or in `options.hooks.upgrade` for WebSocket.
2. Each call supplies `method`, optional `id` and `params`. Without a schema, `params` is an object, an array or `undefined` when omitted. `validate.params` replaces that value with its output. Invalid params stop the call before RPC middleware.
3. `definition.middleware` runs before the selected method's `middleware` and `handler`. Narrow `call.method` to read that method's params. Return `undefined` to continue or reuse the result of `await next()`. Any other return, even `false`, `0` or `null`, replaces the result.
4. `validate.result` runs once on the final success. The handler returns the schema's input. Without a result schema the client type follows the handler's return, so middleware replacements must match it. Both schemas are optional.

A successful `undefined` becomes `null`. Each reply uses native JSON serialization. A `Date` becomes a string. A cycle, `bigint` or omitted `result` fails only that call.

### Errors and notifications

Return `new JSONRPCError({ code, message, data })` for middleware to see via `await next()`. Throw it for middleware to catch. Both skip success validation and send the same error if not handled. Choose an integer outside `-32768` to `-32000`. Only `code`, `message` and optional `data` are public. Plain objects with these fields are successful results. Clients can narrow `JSONRPCErrorObject.data` by code.

Params issues produce `-32602`. Result issues, unexpected exceptions (including thrown `HTTPError`s) and serialization failures produce `-32603`. The endpoint awaits `onError(failure, context)` privately. Reporting errors don't replace replies. Check `failure.kind` for `issues`, `exception`, `application` or `protocol`. Issues and causes can contain secrets. A parse failure has no method.

Only an omitted `id` makes a notification. `0`, `""` and `null` require replies. After processing notifications, including failures, the endpoint sends no JSON-RPC response for them. If no replies remain, HTTP returns `204` and WebSocket sends nothing.

### Transports and batches

HTTP requires POST and `application/json`, `application/json-rpc` or a `+json` media type. For WebSockets, enable upgrades on the server and install h3's optional `crossws` peer for types. `options.hooks` accepts h3's WebSocket hooks except `message`.

Both transports check `Origin` when present. `options.allowedOrigins` replaces the same-origin default with an origin, a list of origins or regular expressions, a predicate or `"*"`. Use explicit public origins behind a TLS-terminating proxy. This check doesn't configure CORS or authenticate callers.

Batch entries run concurrently on one event or peer. Keep state local to each call. **There is no default batch limit.** Set `options.maxBatchSize` to bound calls per message, including notifications. `0` disables arrays (`-32005`), `1` accepts singleton batches and `Infinity` removes the limit. Set transport byte limits separately.

An oversized batch runs no methods and gets one `-32010` error with `data: { limit }`. Both batch refusals use `id: null` and leave the socket open. Notification-only batches stay silent. [Clients can't match batch refusals to individual IDs](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/index.md#a-rejected-json-rpc-batch-has-no-id).

## Typed client

`createEndpointFetch` from `h3-route-tools/fetch` is an ofetch `$fetch` typed by a route map. It takes a path as a rou3 pattern filled with `routerParams`, or as a concrete path. `method`, `query`, `headers`, `body` and the response are typed by the route the path reaches, the response as it arrives over the wire.

```ts
import type { InferRoutes } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";

import { app, endpoints } from "./app.ts";

const $fetch = createEndpointFetch<InferRoutes<typeof endpoints>>({ fetch: app.request });

const openIssues = await $fetch("/projects/web/issues", { query: { status: "open" } });
const created = await $fetch("/projects/:projectId/issues", {
  method: "POST",
  routerParams: { projectId: "web" },
  body: { title: "Typed client" },
});
const refused = await $fetch.raw("/projects/web/issues", {
  method: "POST",
  body: { title: "" },
  ignoreResponseError: true,
});
```

`refused.status` and `refused._data` are typed together, one pair per status.

- Pass `baseURL` to call a remote server, `fetch` to call an h3 app in the same process, or `$fetch` to build on an existing ofetch instance. The request goes through ofetch as given.
- A path with a hole (`` `/c/${id}` ``) is typed by every route it may reach, as rou3 tries a static segment before a dynamic one: the response by each of them, the options by all of them.
- `method` takes every method but `CONNECT` and `TRACE`, which Fetch refuses to send.
- A body is typed by the media type its `content-type` reaches, read as h3 reads it: in any case, around whitespace and parameters. A JSON value needs none when `application/json` reaches its schema, and a form class sets its own, as does a string in a `QUERY` or `OPTIONS` call (ofetch sends it as JSON in the other methods). A `content-type` must be a literal (see [why](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/index.md#a-content-type-the-types-cannot-read)).
- A response from status `400` up throws a `FetchError` unless `ignoreResponseError` is set, and a lower one resolves. A status the route declares that the endpoint also answers on its own (`400`, `415`, `422`, `500`) is typed by either body, the declared one or h3's.
- `EndpointErrors<path, method>` types a route's error responses (status `400` and up) by status, each body as it arrives, for your own error handling: `EndpointErrors<"/projects/:projectId/issues", "POST">[400]` is the body of its `400`. It takes the route map as a third argument, the routes the nitro and Nuxt modules register by default. An error the definition can't tell, such as an `HTTPError` the handler throws with a status it doesn't declare, is left out: declare the status under `validate.response` to type it.
- Without a type argument, the client is typed by the `EndpointRoutes` interface, which the nitro and Nuxt modules augment.

### Type a fetchdts client

`h3-route-tools/fetchdts` projects a route map onto a [fetchdts](https://github.com/unjs/fetchdts) route tree, for clients typed by fetchdts such as Nuxt's `createUseFetch`:

```ts
import type { TypedFetchResponseBody } from "fetchdts";
import type { InferRoutes } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";

type Tree = ToFetchdts<InferRoutes<typeof endpoints>>;
type Issues = TypedFetchResponseBody<Tree, "/projects/web/issues", "GET">;
```

The tree leaves out `QUERY`, which fetchdts has no method for, and `CONNECT` and `TRACE`, which Fetch refuses to send. The routes the nitro and Nuxt modules register project the same way: `ToFetchdts<EndpointRoutes>`, with `EndpointRoutes` from `h3-route-tools/fetch`.

## OpenAPI

`h3-route-tools/openapi` generates an OpenAPI 3.2 document from the endpoints of an app. Requests are described by their schemas' input and responses by their output, with the `400`, `415`, `422` and `500` responses the endpoints answer on their own.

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

### What the document holds

- Diagnostics report what couldn't be documented exactly, each with a code and a severity. The `diagnostics` option changes a code's severity or turns it `off`.
- A route is documented at the path template of each route its optional syntax expands into. `toOpenAPIPaths(route)` lists them, fullest first, and `toOpenAPIPath(route)` gives the fullest.
- An `operationId` is unique across the document. The operations of the base document's `paths` keep theirs, and a generated operation repeating one is documented without it and reported as `operation-id-conflict`.
- A response is documented by the bodies h3 sends for its schema: the strings it allows as `text/plain`, its other values as `application/json`, and both for a schema allowing any value. h3 sends `null` as an empty body. A schema named as a component, or referring to its own root (such as `z.json()`), is documented whole under each media type it allows.
- The `400`, `415`, `422` and `500` an endpoint answers on its own are documented under `application/json`, as `anyOf` with the JSON body the endpoint declares for the same status.

### Customize the document

- An endpoint's `openapi` field is merged over its generated operation, or, as a function, receives it and returns the final one. `defineEndpoint` refuses an object holding a field an Operation Object doesn't have. Such a field, set by a function or by the `operation` hook, is left out and reported as `operation-field-unknown`.
- A schema marked with the `openapiRef` metadata key (`OPENAPI_REF_KEY`) is documented once under `components.schemas`: `z.object({ … }).meta({ openapiRef: "Issue" })`.
- zod and ArkType schemas convert natively, with converter options under `libraryOptions`. Other libraries go through the `jsonSchema` option, a converter for each vendor (`~standard.vendor`), such as valibot's `toStandardJsonSchema`. A vendor listed there converts through its converter, natively convertible schemas included.

## nitro

Add the module, then write route files whose default export is an endpoint:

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

### Type the routes

The module writes the route types to `types/` in nitro's build dir, `node_modules/.nitro/types` by default. Include them in the tsconfig, and `createEndpointFetch()` is typed by every route without a type argument:

```json
{
  "extends": "nitro/tsconfig",
  "include": ["server", "node_modules/.nitro/types"]
}
```

Next to them, `route-tools.check.ts` checks each `validate.params` schema against its file route. It also checks that the endpoint of each method file (`notes.get.ts`) answers its method and declares no operation for a method nitro never routes to the file. A mismatch is a type error, as in a `defineEndpoints` record.

A plain handler file is typed by its return for every method it serves, with its request untyped. A handler module TypeScript resolves no types for, such as a JavaScript file of a package without declarations, is registered without operations, as in Nuxt's own route types.

The `h3-route-tools nitro prepare [dir]` bin writes the route types without a build, for a typecheck in CI or a `postinstall`:

```json
{
  "scripts": {
    "typecheck": "h3-route-tools nitro prepare && tsc --noEmit"
  }
}
```

### Module options

The `routeTools` options:

- `openapi`: serves the document, `false` by default.
  - `route`: `/_openapi.json` by default.
  - `mode`: `auto` (default), `build` or `jit`. `build` prerenders a static file during `nitro build`, leaving the generator out of the server bundle. `jit` ships the generator and builds the document on the first request. `auto` is `build` for `nitro build` and `jit` for `nitro serve`. `nitro dev` always generates it on request.
  - `document`: the partial base document.
  - `diagnostics`: the severity of each diagnostic code, or `off`, as the generator takes it. `{ "undocumented-route": "warning" }` reports plain handlers.
  - `failOn`: `error` (default), `warn` or `never`. It fails a build that writes a static document.
- `register`: serves `defineEndpoints` records under a route prefix (see [Serve a record next to file routes](#serve-a-record-next-to-file-routes)). A `route` that doesn't start with `/`, repeats another entry's, or is a prefix rou3 refuses throws a `TypeError` at setup. A `handler` that doesn't resolve throws an `Error`.

`defineOpenAPIConfig` declares the options a nitro config can't hold, such as functions, in an `openapi.config` file of a scan dir: `server/openapi.config.ts` for the app.

```ts
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { defineOpenAPIConfig } from "h3-route-tools/nitro";
import type { GenericSchema } from "valibot";

export default defineOpenAPIConfig({
  jsonSchema: { valibot: (schema) => toStandardJsonSchema(schema as GenericSchema) },
  libraryOptions: { valibot: { errorMode: "ignore" } },
});
```

Each config file merges over the ones of later scan dirs, and over the inline options: `diagnostics` code by code, `jsonSchema` and `libraryOptions` vendor by vendor. Its `hooks` replace those of later scan dirs as a whole.

### Serve a record next to file routes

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

The check file also checks that each `register` module exports a `defineEndpoints` record whose params schemas fit the paths under its prefix. It checks too that no other route nitro serves takes a path of the record for a method its endpoint answers, as a file route `server/api/[id].get.ts` takes `GET /api/projects`. The document leaves such an operation out, reported as `record-shadowed`.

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

The module types Nuxt's `$fetch` and `useFetch` from the endpoint definitions, the `register` records included, and each method of a file without a method suffix on its own. Nuxt's `TypedServerError` reads the error bodies (`400` and up) of every endpoint, method files (`orders.post.ts`) included: the declared ones, and the `400`, `415`, `422` and `500` an endpoint answers on its own. The auto-imported `EndpointErrors` type gives the same bodies by status (see [Call endpoints from the app](#call-endpoints-from-the-app)).

It takes the nitro module's options, with `openapi.mode` either `build` (default) or `jit`, plus:

- `autoImports`: `true` (default), `false`, or a list of names.
- `experimental.clientSchemas`: `true` (default) or `false`.

### Write server endpoints

The server auto-imports `defineEndpoint`, `defineEndpoints`, `getEndpointInput` and `getValidationFailure`:

```ts
// server/api/me.get.ts
import { getCookie } from "nitro/h3";

export default defineEndpoint({
  method: "GET",

  handler: (event) => ({ session: getCookie(event, "session") ?? null }),
});
```

To answer `401` before an endpoint validates its input, call nuxt-auth-utils' `requireUserSession` in nitro middleware, not endpoint middleware (see [Check access before validation](#check-access-before-validation)).

### Call endpoints from the app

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

- `useEndpointFetch`: `useFetch` sending its requests through the endpoint client, and typed by it. A route pattern requires its `routerParams`, `QUERY` is accepted, and `error.value.data` is typed by the route's error responses. The path may also be a concrete path, a ref or a getter. `routerParams` may be values, refs or getters, and a change refetches.
- `$endpointFetch`: the endpoint client over Nuxt's `$fetch`.
- `useRequestEndpointFetch()`: the endpoint client over `useRequestFetch()`, forwarding the request headers during server rendering.
- `endpointClient`: a `createUseFetch` add-on for your own composables, imported from `h3-route-tools/nuxt/runtime`. Nuxt types those composables, so `routerParams` isn't checked there:

  ```ts
  // app/composables/useLazyEndpointFetch.ts
  import { endpointClient } from "h3-route-tools/nuxt/runtime";

  export const useLazyEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient] });
  ```

- `EndpointErrors<path, method>`: the type of a route's error responses by status, for helpers of your own reading them:

  ```ts
  type SignUpErrors = EndpointErrors<"/api/auth/signup", "POST">;

  function toFieldErrors(error: SignUpErrors[400]) {
    return error.data?.issues ?? [];
  }
  ```

### Validate forms with the endpoint's schemas

`getEndpointSchemas` gives the app the schemas an endpoint validates on the server, so a form can check its values in the browser before sending them. This feature is experimental: `experimental.clientSchemas: false` turns it off.

```vue
<script setup lang="ts">
const { POST } = getEndpointSchemas("/api/issues");

const form = reactive({ title: "", priority: 1 });
const formIssues = ref<readonly { message: string }[]>([]);

async function submit() {
  const validation = await POST.json["~standard"].validate(form);
  formIssues.value = validation.issues ?? [];
  if (validation.issues) return;

  await $endpointFetch("/api/issues", { method: "POST", body: validation.value });
}
</script>
```

`getEndpointSchemas` returns a route's input schemas by method (`GET`, `POST`, …), each with the `params`, `query`, `headers` and `body` its endpoint validates:

- `json`, `formData` and `text` are the body schemas for what you send: the one the endpoint validates a JSON body, a `FormData` or a `text/plain` string with. In a `POST`, `PUT`, `PATCH` or `DELETE` call, `$fetch` sends a plain object as JSON, and a string as JSON too unless you set `content-type: text/plain`. In a `QUERY` call, it sends a string as `text/plain`, and a JSON body needs `JSON.stringify` with its `content-type`. Each is the schema itself, so a library's own API, such as Formisch on a valibot schema, works on it. A shortcut is missing when the endpoint answers that kind of body with `415`, or when its schema can't be shipped to the browser.
- `body` holds every body schema, keyed by media type, for the media types the shortcuts don't cover, such as `application/merge-patch+json` or `application/x-www-form-urlencoded`. A body declared as a single schema is under `application/json`.
- `ALL` holds the schemas every method of the endpoint shares, or those of an endpoint answering every method.

Pass the route's pattern as a string literal, such as `"/api/polls/:id"`. The module reads it at build time and extracts the route's input schemas without the handler. Any other argument fails the build.

Keep the schemas and their dependencies safe to run in the browser. The client build fails if a generated schema module imports directly from the app's or a layer's server directory. Move shared validation to `shared/` and import it directly. The check doesn't follow re-exports or inspect what a package imports.

The schemas run in the browser as part of your app. They can use what the endpoint file imports or declares at its top level, and the `shared/utils/` auto-imports, where you keep the schemas the app and the server share. A `server/utils/` auto-import isn't available in the browser:

- Used at the top level of the schemas, it makes a page calling `getEndpointSchemas` on that route fail to load.
- Used inside a function, such as a refinement, it makes validating throw.

The build warns at the call. A schema the module can't read is left out, with a build warning naming the file, the line and the reason. With webpack and rspack, restart `nuxt dev` to pick up schema changes, and with rspack import shared names explicitly (see [the Nuxt limitations](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/nuxt.md)).

## Limitations

What the library can't type or document, and why, is listed in [the limitations docs](https://github.com/sandros94/h3-route-tools/blob/main/docs/limitations/index.md).

## License

[MIT](./LICENSE) © Sandro Circi
