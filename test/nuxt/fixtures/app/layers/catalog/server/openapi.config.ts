import { defineOpenAPIConfig } from "h3-route-tools/nitro";

export default defineOpenAPIConfig({
  document: { tags: [{ name: "catalog", description: "Products of the catalog layer" }] },
});
