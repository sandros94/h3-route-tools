import { defineOpenAPIConfig } from "route-tools-nuxt/config";

export default defineOpenAPIConfig({
  document: {
    info: { title: "Layered Shop", version: "2.0.0", description: "An app extending a layer" },
    tags: [{ name: "orders", description: "Orders of the app" }],
  },
});
