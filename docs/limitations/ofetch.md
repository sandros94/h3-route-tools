# ofetch

Describes ofetch 1.5.1.

## Body serialization

The endpoint clients hand the body to ofetch as given. ofetch serializes a truthy body only for `PATCH`, `POST`, `PUT` and `DELETE`. It sends a string as is, and a number, `true`, a plain object, an array or a value with `toJSON` as JSON. Only a `content-type` of exactly `application/x-www-form-urlencoded` sends urlencoded text instead: under `application/x-www-form-urlencoded; charset=utf-8` the body is sent as JSON. ofetch sets `content-type: application/json` when none is set, for a string body too.

A falsy body (`0`, `false`, `""`, `null`) and the body of any other method, `QUERY` included, reach `fetch` untouched, so an object is sent as `[object Object]`. ofetch sets `duplex: "half"` on a stream body only under those four methods, so a stream under `QUERY` needs it set by the call. A null-prototype object throws under any method. The body types follow the endpoint's schemas, not these rules.

```ts
await $fetch("/search", { method: "QUERY", body: { q: "bug" } }); // sent as "[object Object]"
```

- **Instead:** send `JSON.stringify(body)` with `content-type: application/json` for QUERY and for a falsy JSON value, and pass `duplex: "half"` with a stream body under QUERY.
- **Upstream:** `QUERY` among ofetch's payload methods.

## `undefined` and `null` header values

ofetch builds the request headers with `new Headers(record)`, which converts each value to a string, as the Fetch spec says. An `undefined` value is sent as the text `"undefined"`, and `null` as `"null"`.

- **Instead:** leave the header out of the record.
