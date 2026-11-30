# rou3

Describes rou3 1.0.0.

## Route expansions read on rou3's public API

The client fills paths and the OpenAPI generator documents routes by the routes a pattern's optional syntax expands into, with their literal text and param names. rou3 exports what a pattern matches (`routeToRegExp`, `compareRoutes`) and the nodes it lands on (`routeNodeKeys`, names anonymized), but not those expansions. The library reads them itself, checked against the installed rou3 by its tests, and reads a filled path back with rou3's `findRoute`, refusing params the router reads differently.

- **Instead:** nothing to do. A rou3 release that reads a pattern differently fails the library's tests before it reaches a release of the library.
- **Upstream:** an export of the expansions of a pattern, such as an `expandRoute(pattern)` returning the routes `addRoute` registers with their param names.

## Unnamed captures after a `**` a group names

rou3 1.0.0 numbers the unnamed captures after `**{:name}?` differently in the route without the group: in `/**{:x}?/(\d+)`, `(\d+)` takes the `**`'s key, so `findRoute` drops the `**` and `routeToRegExp` throws. The library numbers captures once in source order, as `InferRouteParams` types them, so the client refuses to fill these routes where the router reads them otherwise.

- **Instead:** name the capture after the group (`/**{:x}?/:n(\d+)`).
- **Upstream:** [h3js/rou3#252](https://github.com/h3js/rou3/pull/252) numbers them as `InferRouteParams` does.
