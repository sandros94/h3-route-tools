import type { OpenAPIRouteEntry } from "h3-route-tools/openapi";
import { defineHandler } from "nitro/h3";
import type { EventHandlerRequest, EventHandlerWithFetch } from "nitro/h3";

import { files, inline } from "#route-tools/openapi-config";
import routes from "#route-tools/openapi-routes";

import { buildDocument, formatReport, loadEntries, resolveConfig } from "./document.ts";

const config = resolveConfig(inline, { files });
let current: Build | undefined;

const handler: EventHandlerWithFetch<EventHandlerRequest, Promise<string>> = defineHandler(
  async (event) => {
    const { entries, failures, shadowed } = await loadEntries(routes);

    const isCurrent =
      current?.entries.length === entries.length &&
      current.entries.every(
        (entry, index) =>
          entry.route === entries[index]?.route &&
          entry.method === entries[index]?.method &&
          entry.handler === entries[index]?.handler,
      );
    if (!current || !isCurrent) {
      const path = event.url.pathname;
      const started: Build = {
        entries,
        body: buildDocument(entries, { config, failures, shadowed }).then((build) => {
          const report = formatReport(build);
          if (report) console.warn(`[route-tools] ${path}:\n${report}`);

          return JSON.stringify(build.document);
        }),
      };
      started.body.catch(() => {
        if (current === started) current = undefined;
      });
      current = started;
    }

    const body = await current.body;
    event.res.headers.set("content-type", "application/json;charset=UTF-8");
    if (!event.res.headers.has("cache-control")) event.res.headers.set("cache-control", "no-cache");

    return body;
  },
);

export default handler;

interface Build {
  readonly entries: readonly OpenAPIRouteEntry[];
  readonly body: Promise<string>;
}
