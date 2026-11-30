# nitro

Describes nitro 3.0.261103-rc, the published release, and nitro-nightly 3.0.1-20261125-025754-925c1355, which the library is tested against.

## Types do not follow route changes in `vite dev`

The module rewrites the route types on nitro's `build:before` and `compiled` hooks. Under `vite dev`, nitro calls `build:before` once at the server start and rescans the server dir without calling any hook, so the types keep the routes of the server start. `nitro dev` and `nitro build` are not affected.

- **Instead:** restart `vite dev`, or run `h3-route-tools nitro prepare`. The command reads `nitro.config` only, not options passed inline to the `nitro()` vite plugin.
- **Upstream:** a nitro hook after every handler scan under `vite dev`, as `compiled` is under `nitro dev`.

## `defineCachedHandler` hides the endpoint

nitro's `defineCachedHandler` returns a new `EventHandler`. A route file exporting `defineCachedHandler(endpoint)` is typed as a plain handler returning `unknown`, its request untyped, and it is not documented.

- **Instead:** keep the endpoint as the default export and cache the route with nitro `routeRules` (`cache` or `swr`).
- **Upstream:** a cached handler that keeps the type and the own properties of the handler it wraps.
