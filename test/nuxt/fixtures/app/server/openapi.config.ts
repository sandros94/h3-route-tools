import { defineOpenAPIConfig } from "h3-route-tools/nitro";

export default defineOpenAPIConfig({
  document: {
    info: { description: "An app extending a layer" },
    tags: [{ name: "orders", description: "Orders of the app" }],
  },
});
