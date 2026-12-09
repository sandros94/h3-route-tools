# fetchdts

Describes fetchdts 0.2.0.

## Route map parts fetchdts cannot express

`h3-route-tools/fetchdts` projects a route map onto fetchdts' route tree, for clients typed by fetchdts such as Nuxt's `createUseFetch`. fetchdts cannot express some parts of the map:

- **No QUERY method.** QUERY operations are left out of the tree.
- **No params types.** Params are anonymous segments, so a pattern path with typed `params` is not possible.
- **One success and one error body per method.** Responses below status 400 become `response` and the others `errorResponse`, so a status cannot be told apart from another. An operation declaring a redirect has both typed as `unknown`, since a call resolves to the redirect itself or to its target's response, and fails with its target's error.
- **No request content types.** A body is the union of its media types, not tied to a `content-type`.
- **HEAD body typed like GET.** A node that declares no HEAD answers HEAD with its GET endpoint. The tree declares HEAD only for a route with its own HEAD operation, typed without a body, so the HEAD response of any other route is typed with the GET body instead of an empty one.
- **Regex params and mixed segments match any segment.** fetchdts matches a param against any segment. A route a path may or may not reach, through a param with a regex (`/re/:id(\\d+)`) or a segment of several params (`/mix/:name.:ext`), is typed as reached by every path of its shape, while h3 answers `404` where the path does not match it. `GET /re/ab` is typed by the `/re/:id(\\d+)` endpoint, and `GET /mix/ab` by the `/mix/:name.:ext` one, while the server answers both with a `404`.
- **Per-method fallthrough.** A path matching several routes is typed per method by the first route declaring that method. rou3 1.0.0 stops at the first route registered for the method or for every method, which answers a method it does not declare with a `405`. With a `defineEndpoints` record `{ "/c/search": search, "/c/:sku": sku }` where `search` answers QUERY only, fetchdts types `GET /c/search` by `sku` while the server answers `405`.

`createEndpointFetch` types all of these. Upstream, each item is a candidate fetchdts feature.
