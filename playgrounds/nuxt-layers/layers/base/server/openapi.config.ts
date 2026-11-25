import { defineOpenAPIConfig } from "route-tools-nuxt/config";

export default defineOpenAPIConfig({
  document: {
    info: { title: "Catalog Base", version: "1.0.0" },
    tags: [{ name: "catalog", description: "Products from the base layer" }],
  },
});
