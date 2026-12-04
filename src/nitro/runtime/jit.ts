import { createDocumentCache, setDocumentHeaders } from "h3-route-tools/openapi/internal";
import { defineHandler } from "nitro/h3";
import type { EventHandlerRequest, EventHandlerWithFetch } from "nitro/h3";

import { files, inline } from "#route-tools/openapi-config";
import routes from "#route-tools/openapi-routes";

import { generateDocument, formatReport, loadEntries, resolveConfig } from "./document.ts";

const config = resolveConfig(inline, { files });
const cache = createDocumentCache();

const handler: EventHandlerWithFetch<EventHandlerRequest, Promise<string>> = defineHandler(
  async (event) => {
    const { entries, failures, shadowed } = await loadEntries(routes);
    const path = event.url.pathname;
    const body = await cache(entries, async () => {
      const build = await generateDocument(entries, { config, failures, shadowed });
      const report = formatReport(build);
      if (report) console.warn(`[route-tools] ${path}:\n${report}`);

      return JSON.stringify(build.document);
    });
    setDocumentHeaders(event);

    return body;
  },
);

export default handler;
