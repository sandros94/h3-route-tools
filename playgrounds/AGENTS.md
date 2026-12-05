# Playgrounds

Each playground is a realistic project built on h3-route-tools, a pnpm workspace package that CI typechecks. Unrealistic patterns teach bad practice and hide what the library really does, so each one is written as a real project would be, and adds a use case no other playground or test fixture covers. A playground whose use case another one or a fixture already covers gets removed.

- `h3-bookmarks/`: an h3 app on a Cloudflare Worker (`src/app.ts`, `src/worker.ts`), storing bookmarks in a Durable Object's SQLite, with a command line client typed by the app's routes (`cli.ts`).
- `nitro-links/`: a nitro link shortener API on the nitro module: accounts, sessions, SQLite through `useDatabase`, `302` redirects recording clicks, an NDJSON click report and an HTML admin page. Its server needs `NITRO_SESSION_PASSWORD` (see its `.env.example`).
- `nuxt-polls/`: a Nuxt poll app, SQLite through nitro's `useDatabase` and Valibot schemas. It types Nuxt's own `useFetch` and `$fetch` without the endpoint clients, and validates its new-poll form before submitting with Formisch, on the endpoint's own schema (`getEndpointSchemas`).
- `nuxt-tracker/`: a full-stack Nuxt issue tracker on the Nuxt module and its endpoint clients: accounts, sessions through nuxt-auth-utils, SQLite through nitro's `useDatabase`. Its sign-up shares a `shared/utils` schema that each side extends with the data checks only it can run: the server against the database, the app through `/api/auth/_check`. Its built server needs `NUXT_APP_SECRET` (see its `.env.example`).

Typecheck them all with `pnpm typecheck:playgrounds`, or one with `pnpm -C playgrounds/<name> typecheck`.

## Conventions

- A pattern fixed in one playground is fixed the same way in every other one.
- Code shared by several server files lives in `server/utils/`. nitro has no auto-imports, so the nitro playground imports it explicitly. In a Nuxt playground, code both the app and the server use lives in `shared/utils/`.
- Sessions use h3's or nitro's `useSession`, never fake auth such as a static bearer token. The session's `data` holds the signed-in user, typed through the session data generic, with no database round trip per request and no `event.context.user`. In nitro, `useUserSession(event)` reads the session and `requireUserSession(event)` returns `{ user }` or throws `401`. In Nuxt, nuxt-auth-utils provides both.
- An endpoint for signed-in users checks the session in a `signedIn` middleware made with `onRequest`, so a guest gets `401` before any validation runs. Middleware otherwise holds only checks that don't depend on the input.
- An endpoint read by `getEndpointSchemas` declares every schema inline, params and query included, as the feature's showcase. Params schemas other routes share go to `server/utils/`, and constants both the form and the schema use stay in `shared/utils/`.
- A `/* sql */` marker goes only on plain SQL strings (table definitions, Durable Object `exec`, prepared statements), never on `useDatabase().sql` templates: there it breaks the editor's SQL coloring.
- A Nuxt page awaits the `useFetch` of its main content, then throws `createError({ status, statusText, fatal: true })` on an error, for a server-rendered 404 and the client error page. Side content isn't awaited, and its fetches start before the main `await`.
- A Nuxt playground declares no dependency Nuxt already provides to the app, such as `ofetch`, `h3` or `defu`.
