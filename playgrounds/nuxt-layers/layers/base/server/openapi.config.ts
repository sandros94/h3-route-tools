import { defineOpenAPIConfig } from "route-tools-nuxt/config";

export default defineOpenAPIConfig({
  document: { tags: [{ name: "catalog", description: "Products from the base layer" }] },
});
