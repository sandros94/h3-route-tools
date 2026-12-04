import { defineHandler } from "h3";
import type { EventHandler, H3Core } from "h3";

import { formatDiagnostics } from "./diagnostics.ts";
import type { Diagnostic } from "./diagnostics.ts";
import { generateOpenAPIDocument } from "./generate.ts";
import type { OpenAPIGeneratorConfig, OpenAPIRouteEntry } from "./generate.ts";

/**
 * The options of {@link defineOpenAPIHandler}: the generator options, plus `onDiagnostics`. `onDiagnostics` receives the diagnostics of each build, instead of the handler logging warnings and errors with `console.warn`.
 *
 * @example
 * const config: OpenAPIHandlerConfig = { document: { info: { title: "Tracker", version: "1.0.0" } }, onDiagnostics: (diagnostics) => logger.warn(diagnostics) };
 */
export interface OpenAPIHandlerConfig extends OpenAPIGeneratorConfig {
  onDiagnostics?: (diagnostics: Diagnostic[]) => void;
}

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
export function defineOpenAPIHandler(config: OpenAPIHandlerConfig): EventHandler {
  const { onDiagnostics, ...generatorConfig } = config;
  const builds = new WeakMap<H3Core, Build>();

  return defineHandler((event) => {
    const { app } = event;
    if (!app) throw new TypeError("defineOpenAPIHandler serves the app it is registered on");

    const entries = getRouteEntries(app);
    let build = builds.get(app);
    const isCurrent =
      build?.entries.length === entries.length &&
      build.entries.every(
        (entry, index) =>
          entry.route === entries[index]?.route &&
          entry.method === entries[index]?.method &&
          entry.handler === entries[index]?.handler,
      );
    if (!build || !isCurrent) {
      const path = event.url.pathname;
      const body = generateOpenAPIDocument(entries, generatorConfig).then(
        ({ document, diagnostics }) => {
          if (onDiagnostics) onDiagnostics(diagnostics);
          else {
            const logged = diagnostics.filter(({ severity }) => severity !== "info");
            const count = `${logged.length} diagnostic${logged.length === 1 ? "" : "s"}`;
            if (logged.length > 0) {
              console.warn(`[openapi] ${count} in ${path}:\n${formatDiagnostics(logged)}`);
            }
          }

          return JSON.stringify(document);
        },
      );
      const started: Build = { entries, body };
      body.catch(() => {
        if (builds.get(app) === started) builds.delete(app);
      });
      builds.set(app, started);
      build = started;
    }

    return build.body.then((body) => {
      event.res.headers.set("content-type", "application/json;charset=UTF-8");
      if (!event.res.headers.has("cache-control")) {
        event.res.headers.set("cache-control", "no-cache");
      }

      return body;
    });
  });
}

/**
 * Lists the route registrations of an h3 app in registration order, as {@link generateOpenAPIDocument} takes them. A sub-app mounted with `app.mount` is listed under its base, with the routes it had when it was mounted. It reads h3's internal `app["~routes"]` table.
 *
 * @example
 * // openapi.build.ts, run before bundling the server that serves the file
 * const { document, diagnostics } = await generateOpenAPIDocument(getRouteEntries(app), config);
 * if (diagnostics.length > 0) console.warn(formatDiagnostics(diagnostics));
 * if (diagnostics.some(({ severity }) => severity === "error")) process.exit(1);
 * await writeFile(".output/openapi.json", JSON.stringify(document));
 */
export function getRouteEntries(app: H3Core): OpenAPIRouteEntry[] {
  return app["~routes"].flatMap(({ route, method, handler }) =>
    route === undefined ? [] : [{ route, method, handler }],
  );
}

// #region internal

interface Build {
  readonly entries: OpenAPIRouteEntry[];
  readonly body: Promise<string>;
}

// #endregion
