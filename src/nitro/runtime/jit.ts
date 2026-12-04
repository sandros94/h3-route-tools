import type { OpenAPIRouteEntry } from "h3-route-tools/openapi";
import { defineHandler } from "nitro/h3";
import type { EventHandlerRequest, EventHandlerWithFetch } from "nitro/h3";

import { files, inline } from "#route-tools/openapi-config";
import routes from "#route-tools/openapi-routes";

import { buildDocument, formatReport, loadEntries, resolveConfig } from "./document.ts";

interface Build {
  readonly entries: readonly OpenAPIRouteEntry[];
  readonly body: Promise<string>;
}

const config = resolveConfig(inline, { files });
let current: Build | undefined;

function start(
  entries: OpenAPIRouteEntry[],
  {
    failures,
    shadowed,
    path,
  }: Pick<Awaited<ReturnType<typeof loadEntries>>, "failures" | "shadowed"> & { path: string },
): Build {
  const build: Build = {
    entries,
    body: buildDocument(entries, { config, failures, shadowed }).then((result) => {
      const report = formatReport(result);
      if (report) console.warn(`[route-tools] ${path}:\n${report}`);
      return JSON.stringify(result.document);
    }),
  };
  build.body.catch(() => {
    if (current === build) current = undefined;
  });
  return build;
}

function sameEntries(a: readonly OpenAPIRouteEntry[], b: readonly OpenAPIRouteEntry[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (entry, i) =>
        entry.route === b[i]?.route &&
        entry.method === b[i]?.method &&
        entry.handler === b[i]?.handler,
    )
  );
}

const handler: EventHandlerWithFetch<EventHandlerRequest, Promise<string>> = defineHandler(
  async (event) => {
    const { entries, failures, shadowed } = await loadEntries(routes);
    if (!current || !sameEntries(current.entries, entries)) {
      current = start(entries, { failures, shadowed, path: event.url.pathname });
    }
    const body = await current.body;
    event.res.headers.set("content-type", "application/json;charset=UTF-8");
    if (!event.res.headers.has("cache-control")) event.res.headers.set("cache-control", "no-cache");
    return body;
  },
);

export default handler;
