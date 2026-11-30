# Schema libraries and JSON Schema converters

Describes zod 4.6.7, valibot 1.5.0 with `@valibot/to-json-schema` 1.8.0, and ArkType 2.2.10.

## zod documents a coerced input by its output type

`z.coerce.number()` converts to `{ "type": "number" }` for its input too. This matters for a coerced field in a JSON body, which then accepts a string the document does not allow. For query, path and header parameters, `{ "type": "number" }` is the usual OpenAPI description, so rewriting them is optional.

- **Instead:** rewrite the schema in a `hooks.schema` of the generator config, or with zod's `override` through `libraryOptions.zod`.
- **Upstream:** zod's `io: "input"` ignores `coerce`, though its own option docs list coerced primitives.

## A schema the converter cannot represent

A converter that throws is reported as `schema-conversion-failed` (an error) and documented as `{}`.

zod throws for the output of a transform (the input side converts), and for `z.date()` and `z.bigint()` on both sides. `unrepresentable: "any"` documents them as `{}`. `unrepresentable` also accepts a function, which returns the JSON Schema to document instead, for example `{ type: "string", format: "date-time" }` for `z.date()`.

valibot throws for `v.transform` on the output side only, and for `v.check` on both sides. `errorMode: "ignore"` documents the base schema without the action.

ArkType never throws through `~standard.jsonSchema`: a type it cannot represent (`Date`, the output of a morph) is documented as `{}`, with no diagnostic.

```ts
libraryOptions: {
  zod: {
    unrepresentable: ({ zodSchema }) =>
      zodSchema._zod.def.type === "date" ? { type: "string", format: "date-time" } : "throw",
  },
  valibot: { errorMode: "ignore" },
}
```

- **Instead:** the converter's options through `libraryOptions`, a `hooks.schema`, or the endpoint's `openapi` override.

## ArkType emits no `default` keyword

Through `~standard.jsonSchema`, ArkType emits no `default` keyword, while its own `toJsonSchema()` does.

A converter listed under `arktype` in the `jsonSchema` option takes over every ArkType schema, so its input side can come from `toJsonSchema()`. Unlike `~standard.jsonSchema`, `toJsonSchema()` throws for a type it cannot represent (`Date`, a morph), reported as `schema-conversion-failed`, unless its `fallback` option documents it.

```ts
jsonSchema: {
  arktype: (schema) => {
    const ark = schema as Type;
    const standard = ark["~standard"];
    return {
      "~standard": {
        ...standard,
        jsonSchema: {
          ...standard.jsonSchema,
          input: () => ({ ...ark.toJsonSchema({ fallback: (ctx) => ctx.base }) }),
        },
      },
    };
  },
}
```

- **Instead:** that converter, or add `default` in a `hooks.schema` of the generator config.
- **Upstream:** `default` in ArkType's Standard JSON Schema output, as `toJsonSchema()` emits it.

## Schemas without native JSON Schema

OpenAPI generation reads `~standard.jsonSchema`. valibot needs `@valibot/to-json-schema`'s `toStandardJsonSchema`, listed under `valibot` in the `jsonSchema` option. Effect ships a public `Schema.toStandardJSONSchemaV1`, which gives a Standard Schema with native JSON Schema, so Effect needs no converter. A schema neither provides is reported as `schema-unsupported` and documented as `{}`. Validation and types work with any Standard Schema.

- **Instead:** a converter for the vendor in the `jsonSchema` option, as the `defineOpenAPIConfig` example of the [README](../../README.md) gives for valibot.

## Component names on transformed schemas

The `openapiRef` metadata key names the component a schema is documented as. Where the key survives a transform depends on the library.

- **Instead:** in zod, set the key after the transform. In valibot, set it before `v.transform`: a key set after it is dropped from the input. In ArkType, set it after declaring the key through `ArkEnv.meta`.
