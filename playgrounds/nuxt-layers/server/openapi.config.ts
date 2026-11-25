import { defineOpenAPIConfig } from "route-tools-nuxt/config";

export default defineOpenAPIConfig({
  document: {
    info: { description: "An app extending a layer" },
    tags: [{ name: "orders", description: "Orders of the app" }],
  },
});
