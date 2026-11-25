import { defineHandler } from "nitro/h3";
import { files, inline } from "#route-tools/openapi-config";
import routes from "#route-tools/openapi-routes";

import { buildDocument, formatReport, loadEntries, resolveConfig } from "./document.ts";
import type { PrerenderedDocument } from "./document.ts";

export default defineHandler(async (event) => {
  const { entries, failures } = await loadEntries(routes);
  const build = await buildDocument(entries, {
    config: resolveConfig(inline, { files }),
    failures,
  });
  event.res.headers.set("content-type", "application/json;charset=UTF-8");
  const prerendered: PrerenderedDocument = { ...build, report: formatReport(build) };
  return JSON.stringify(prerendered);
});
