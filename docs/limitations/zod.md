# zod

Describes zod 4.6.7, and zod 3.25.76 where an entry names it. For the limits every schema library shares, see [Schema libraries and JSON Schema converters](./schemas.md).

## Async checks run twice

Through `~standard.validate`, the Standard Schema call the endpoints validate with, zod first validates a schema synchronously. When it reaches an async part (a `refine`, `superRefine`, `check` or `transform` with an `async` function, inside a `pipe`, `catch` or `default` too), it starts over asynchronously. Every check and transform of the schema runs twice, the async one included: an async `refine` querying a database queries it twice per request. zod 3 does this on the first validation of each schema only, zod 4 on every validation.

valibot, yup and Effect Schema run each part once.

- **Instead:** run a costly lookup in the handler, after the schemas passed, or in a `middleware` before them.
- **Upstream:** [colinhacks/zod#6610](https://github.com/colinhacks/zod/issues/6610)

## A rejecting async check leaves an unhandled rejection

When an async part throws, as a lookup does when its database is down, the request answers `500`, and zod leaves the promise of its synchronous attempt unhandled: on every validation with zod 4, on the first validation of each schema with zod 3. What happens next depends on the runtime:

- Node.js and Deno exit, unless the app listens for `unhandledRejection`. nitro's `node`, `bun` and `deno` presets do, and log it.
- Bun and workerd log it and keep serving.

- **Instead:** run the lookup in the handler, where a thrown error answers `500` and nothing is left unhandled.
- **Upstream:** [colinhacks/zod#6774](https://github.com/colinhacks/zod/issues/6774)

## A coerced input is documented by its output type

`z.coerce.number()` converts to `{ "type": "number" }` for its input too. This matters for a coerced field in a JSON body, which then accepts a string the document does not allow. For query, path and header parameters, `{ "type": "number" }` is the usual OpenAPI description, so rewriting them is optional.

- **Instead:** rewrite the schema in a `hooks.schema` of the generator config, or with zod's `override` through `libraryOptions.zod`.
- **Upstream:** zod's `io: "input"` ignores `coerce`, though its own option docs list coerced primitives.
