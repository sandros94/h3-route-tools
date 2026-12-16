/*
 * The workerd entry of the app of `app.mjs`, bundled and run through miniflare by `matrix.mjs`.
 */
import { app } from "./app.mjs";

export default { fetch: (request) => app.fetch(request) };
