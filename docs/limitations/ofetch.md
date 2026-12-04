# ofetch

Describes ofetch 1.5.1.

## Body serialization

The endpoint clients hand the body to ofetch as given, but for `QUERY`. ofetch serializes a truthy body only for `PATCH`, `POST`, `PUT` and `DELETE`. It sends a string as is, and a number, `true`, a plain object, an array or a value with `toJSON` as JSON. Only a `content-type` of exactly `application/x-www-form-urlencoded` sends urlencoded text instead: under `application/x-www-form-urlencoded; charset=utf-8` the body is sent as JSON. ofetch sets `content-type: application/json` when none is set, for a string body too.

A falsy body (`0`, `false`, `""`, `null`) and the body of any other method reach `fetch` untouched, so an object is sent as `[object Object]`. ofetch sets `duplex: "half"` on a stream body only under those four methods. A null-prototype object throws under any method. The body types follow the endpoint's schemas, not these rules.

The endpoint clients send a `QUERY` body as ofetch sends a body under those four methods, `duplex` included, until ofetch does it itself. A plain `$fetch` still sends it untouched.

```ts
await $endpointFetch("/search", { method: "QUERY", body: { q: "bug" } }); // sent as JSON
await $fetch("/search", { method: "QUERY", body: { q: "bug" } }); // sent as "[object Object]"
```

- **Instead:** send `JSON.stringify(body)` with `content-type: application/json` for a falsy JSON value, and for a QUERY body through a plain `$fetch`.
- **Upstream:** `QUERY` among ofetch's payload methods.

## `undefined` and `null` header values

ofetch builds the request headers with `new Headers(record)`, which converts each value to a string, as the Fetch spec says. An `undefined` value is sent as the text `"undefined"`, and `null` as `"null"`.

- **Instead:** leave the header out of the record.
