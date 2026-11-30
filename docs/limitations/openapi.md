# OpenAPI

Describes OpenAPI 3.2.

## Route params a path template cannot express

An OpenAPI path param stands for one segment: its value must not contain an unescaped `/`, and a path template has no syntax for a pattern or for a param that may be absent. A route with optional syntax is documented at the template of each route rou3 expands it into (`/opt/:x?` at `/opt` and `/opt/{x}`, as `toOpenAPIPaths` lists them), each param required where it is present. Catch-all, unnamed and constrained params, and a param one route matches both present and absent (`/wild/**` also matching `/wild`, nitro's `/files/:path(.*)` of `files/[...path].ts` also matching `/files`, `/a/*-{:x}?` also matching `/a/v-`), are documented as plain path params, reported as `route-template` (info).

- **Instead:** the endpoint's `openapi` override, to describe such a param further.
