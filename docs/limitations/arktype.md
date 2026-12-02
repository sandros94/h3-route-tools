# ArkType

Describes ArkType 2.2.10. For the limits every schema library shares, see [Schema libraries and JSON Schema converters](./schemas.md).

## No `default` keyword in the JSON Schema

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
