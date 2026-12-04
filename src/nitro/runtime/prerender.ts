import { defineHandler } from "nitro/h3";
import type { EventHandlerRequest, EventHandlerWithFetch } from "nitro/h3";

import { files, inline } from "#route-tools/openapi-config";
import routes from "#route-tools/openapi-routes";

import { generateDocument, formatReport, loadEntries, resolveConfig } from "./document.ts";
import type { PrerenderedDocument } from "./document.ts";

const handler: EventHandlerWithFetch<EventHandlerRequest, Promise<string>> = defineHandler(
  async (event) => {
    const { entries, failures, shadowed } = await loadEntries(routes);

    const build = await generateDocument(entries, {
      config: resolveConfig(inline, { files }),
      failures,
      shadowed,
    });
    const prerendered: PrerenderedDocument = { ...build, report: formatReport(build) };

    event.res.headers.set("content-type", "application/json;charset=UTF-8");

    return JSON.stringify(prerendered);
  },
);

export default handler;
