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

## Methods a method file does not answer

nitro routes method files (`items.get.ts`) itself, so another method on their path gets nitro's answer, not an endpoint's. That is nitro's `405`, with an `Allow` header listing the method files of the path, or a `404` where nitro's router finds no route for the method. An endpoint in a file without a method suffix, or in a `routeTools.register` record, answers an undeclared method with its own `405`, whose `Allow` lists HEAD next to GET.

- **Instead:** put the methods of a path in one file without a method suffix, or in a record, for one `405` shape.
- **Upstream:** nitro listing HEAD in the `Allow` of a GET method file, as nitro-nightly does.

## HEAD is typed as h3 routes it

The typed client types a HEAD call by the route h3 serves it with: the first route registered for HEAD or every method, else the route a GET request reaches. The route's GET operation types it, unless the route declares HEAD. nitro routes HEAD its own way, so where routes of different methods match one path, nitro can serve another route than the one the client types.

nitro-nightly registers a HEAD copy of each GET route that has no HEAD route of the same pattern, so a GET route rou3 tries first answers HEAD:

```ts
// routes/p/[a]/q.get.ts and routes/p/[...rest].ts
// HEAD /p/x/q: typed by `[...rest].ts`, served by `q.get.ts`

// routes/p/s.get.ts and routes/p/[x].head.ts
// HEAD /p/s: typed by `[x].head.ts`, served by `s.get.ts`
```

nitro 3.0.261103-rc registers no HEAD copies. It serves HEAD by the first route registered for HEAD or every method, as h3 does, but by GET when that route is registered for every method, so it serves the first example by `q.get.ts` too. A HEAD request to a path that only routes of other methods match gets a `404` there, and a `405` in the nightly.

- **Instead:** declare HEAD on the route that should answer it, as a `.head.ts` file or a `head` operation.
- **Upstream:** nitro serving HEAD as h3 does.
