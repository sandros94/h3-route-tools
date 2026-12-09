# TypeScript

Describes TypeScript 7.0.2.

## Typed request headers are lowercase

Fetch `Headers` lowercases header names, so header schemas declare lowercase names: a required schema key `"X-Tenant"` never matches and always answers `400`. The client types the names as the schema declares them, since a plain record type has no case-insensitive keys, and calls send them lowercase.

```ts
const me = defineEndpoint({
  method: "GET",
  validate: { headers: z.object({ "x-tenant": z.string() }) },

  handler: (event) => getEndpointInput(event).headers["x-tenant"],
});

await $fetch("/me", { headers: { "x-tenant": "acme" } }); // "X-Tenant" does not satisfy the schema
```

An optional declared header written in another case is not type-checked: it passes as an undeclared header, and the server answers `400` to a value its schema rejects.

- **Instead:** write declared header names lowercase. Headers the route does not declare are passed as sent.

## What the client types cannot check

Some values the client input types accept fail at runtime, as TypeScript cannot express them:

- `NaN` in a number field is sent as `null` in JSON, and the server answers `400`.
- Refinements are dropped from input types by every schema library: the input of zod's `z.email()` is `string`, and so is the input of ArkType's `"string.numeric.parse"`. The client accepts `limit: "abc"`, and the server answers `400`.
- The contents of a hand-built `FormData` or `URLSearchParams` are not typed, and the server answers `400` to contents its schema rejects.
- A `bigint` inside an `unknown` field makes `JSON.stringify` throw in the client, before the request is sent.
- A class instance (not a built-in) in place of a plain object at the top of a JSON body is sent as `[object Object]` with a `text/plain` content type, and the server answers `415`.

`TypedFormData<Entries>` and `TypedSearchParams<Entries>` describe form contents for the types.

- **Instead:** none.

## The generated checks are errors

`tsc` has no warning level, so each issue of the generated check file is a type error, as a mismatch in a `defineEndpoints` record is: a `validate.params` schema that does not match its file route, a method file whose endpoint does not answer its method or declares a method nitro never routes to the file, a `register` module that does not export a `defineEndpoints` record or whose params schemas declare keys the paths under its prefix do not capture, and a record path another route takes.

- **Instead:** none.
