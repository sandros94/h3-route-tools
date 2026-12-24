import { defineHandler } from "h3";
import type { EventHandlerWithFetch, H3Core, H3Event } from "h3";

import { formatDiagnostics } from "./diagnostics.ts";
import type { Diagnostic } from "./diagnostics.ts";
import { generateOpenAPIDocument } from "./generate.ts";
import type { OpenAPIGeneratorOptions, OpenAPIRouteEntry } from "./generate.ts";

/**
 * The options of {@link defineOpenAPIHandler}: the generator options, plus `onDiagnostics`. `onDiagnostics` receives the diagnostics of each build, instead of the handler logging warnings and errors with `console.warn`.
 *
 * @example
 * const options: OpenAPIHandlerOptions = { document: { info: { title: "Tracker", version: "1.0.0" } }, onDiagnostics: (diagnostics) => logger.warn(diagnostics) };
 */
export interface OpenAPIHandlerOptions extends OpenAPIGeneratorOptions {
  onDiagnostics?: (diagnostics: Diagnostic[]) => void;
}

/** @deprecated Use {@link OpenAPIHandlerOptions}. */
export type OpenAPIHandlerConfig = OpenAPIHandlerOptions;

/**
 * Creates an h3 handler serving the OpenAPI document of the app it is registered on, as JSON. It sends `cache-control: no-cache`, unless a middleware sets another.
 *
 * The document is generated on the first request and shared by the requests arriving while it builds. It is generated again whenever the app's route table changes or a build fails. To add a UI, serve a page that loads the document.
 *
 * @example
 * app.get("/_openapi.json", defineOpenAPIHandler({ document: { info: { title: "Tracker", version: "1.0.0" } } }));
 * app.get("/_docs", () =>
 *   html`<script id="api-reference" data-url="/_openapi.json"></script><script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>`,
 * );
 */
export function defineOpenAPIHandler(options: OpenAPIHandlerOptions): EventHandlerWithFetch {
  const { onDiagnostics, ...generatorOptions } = options;
  const cacheByApp = new WeakMap<H3Core, DocumentCache>();
  return defineHandler((event) => {
    const { app } = event;
    if (!app) throw new TypeError("defineOpenAPIHandler serves the app it is registered on");

    const cache = cacheByApp.get(app) ?? createDocumentCache();
    cacheByApp.set(app, cache);
    const path = event.url.pathname;
    const body = cache(getRouteEntries(app), async (entries) => {
      const { document, diagnostics } = await generateOpenAPIDocument(entries, generatorOptions);

      if (onDiagnostics) onDiagnostics(diagnostics);
      else {
        const logged = diagnostics.filter(({ severity }) => severity !== "info");
        const count = `${logged.length} diagnostic${logged.length === 1 ? "" : "s"}`;

        if (logged.length > 0) {
          console.warn(`[openapi] ${count} in ${path}:\n${formatDiagnostics(logged)}`);
        }
      }

      return JSON.stringify(document);
    });

    return body.then((json) => {
      setDocumentHeaders(event);
      return json;
    });
  });
}

/**
 * A cache of the JSON document of a list of route entries, see {@link createDocumentCache}.
 *
 * @internal
 */
export type DocumentCache = (
  entries: readonly OpenAPIRouteEntry[],
  build: (entries: readonly OpenAPIRouteEntry[]) => Promise<string>,
) => Promise<string>;

/**
 * Creates a cache of a JSON document, built by `build` from the route entries of the last call and built again when they change. A failed build is dropped, so the next call builds again.
 *
 * @internal
 * @example
 * const cache = createDocumentCache();
 * const body = await cache(entries, async (entries) => JSON.stringify((await generateOpenAPIDocument(entries)).document));
 */
export function createDocumentCache(): DocumentCache {
  let current: { entries: readonly OpenAPIRouteEntry[]; body: Promise<string> } | undefined;
  return (entries, build) => {
    const isCurrent =
      current?.entries.length === entries.length &&
      current.entries.every(
        (entry, index) =>
          entry.route === entries[index]?.route &&
          entry.method === entries[index]?.method &&
          entry.handler === entries[index]?.handler,
      );
    if (current && isCurrent) return current.body;

    const started = { entries, body: build(entries) };
    started.body.catch(() => {
      if (current === started) current = undefined;
    });
    current = started;

    return started.body;
  };
}

/**
 * Sets the headers of a JSON document response: its `content-type`, and `cache-control: no-cache` unless a middleware set another.
 *
 * @internal
 * @example
 * setDocumentHeaders(event);
 */
export function setDocumentHeaders(event: H3Event): void {
  event.res.headers.set("content-type", "application/json;charset=UTF-8");
  if (!event.res.headers.has("cache-control")) event.res.headers.set("cache-control", "no-cache");
}

/**
 * Lists the route registrations of an h3 app in registration order, as {@link generateOpenAPIDocument} takes them. A sub-app mounted with `app.mount` is listed under its base, with the routes it had when it was mounted. It reads h3's internal `app["~routes"]` table.
 *
 * @example
 * // openapi.build.ts, run before bundling the server that serves the file
 * const { document, diagnostics } = await generateOpenAPIDocument(getRouteEntries(app), options);
 * if (diagnostics.length > 0) console.warn(formatDiagnostics(diagnostics));
 * if (diagnostics.some(({ severity }) => severity === "error")) process.exit(1);
 * await writeFile(".output/openapi.json", JSON.stringify(document));
 */
export function getRouteEntries(app: H3Core): OpenAPIRouteEntry[] {
  return app["~routes"].flatMap(({ route, method, handler }) =>
    route === undefined ? [] : [{ route, method, handler }],
  );
}
