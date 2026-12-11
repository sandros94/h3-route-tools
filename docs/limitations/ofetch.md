# ofetch

Describes ofetch 1.5.1.

## Body serialization

The endpoint clients hand the body to ofetch as given. ofetch serializes a truthy body only for `PATCH`, `POST`, `PUT` and `DELETE`. It sends a string as is, and a number, `true`, a plain object, an array or a value with `toJSON` as JSON. Only a `content-type` of exactly `application/x-www-form-urlencoded` sends urlencoded text instead: under `application/x-www-form-urlencoded; charset=utf-8` the body is sent as JSON. ofetch sets `content-type: application/json` when none is set, for a string body too.

A falsy body (`0`, `false`, `""`, `null`) and the body of any other method reach `fetch` untouched, so an object is sent as `[object Object]`. ofetch sets `duplex: "half"` on a stream body only under those four methods. A null-prototype object throws under any method. The body types follow which methods ofetch serializes and its exact urlencoded rule, but not how it sends a string or a falsy value: a body that is a string, a falsy value or `null` is typed by the endpoint's schema.

- **Instead:** send `JSON.stringify(body)` with `content-type: application/json` for a falsy JSON value.

## QUERY body

ofetch leaves `QUERY` out of its payload methods, so a `QUERY` body reaches `fetch` as given: no JSON serialization, no `content-type` and no `duplex`. A `QUERY` call needs a body `fetch` sends as is, such as a string, a `URLSearchParams`, a `FormData` or a `Blob`, with the `content-type` the route reads, and `duplex: "half"` for a stream. The endpoint clients type a `QUERY` body that way, and an `OPTIONS` body, which ofetch leaves out too. ofetch also retries a `QUERY` call as it retries a `GET` one, once by default, as it counts only its payload methods as unsafe to retry.

```ts
await $endpointFetch("/search", {
  method: "QUERY",
  body: JSON.stringify({ q: "bug" }),
  headers: { "content-type": "application/json" },
}); // sent as JSON
await $endpointFetch("/search", { method: "QUERY", body: { q: "bug" } }); // type error, sent as "[object Object]"
```

- **Instead:** `JSON.stringify(body)` with `content-type: application/json` for a JSON body, and `retry: 0` where a repeated `QUERY` matters.
- **Upstream:** `QUERY` among ofetch's payload methods.

## `undefined` and `null` header values

ofetch builds the request headers with `new Headers(record)`, which converts each value to a string, as the Fetch spec says. An `undefined` value is sent as the text `"undefined"`, and `null` as `"null"`.

- **Instead:** leave the header out of the record.
