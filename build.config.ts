import { defineBuildConfig } from "obuild/config";

export default defineBuildConfig({
  entries: [
    {
      type: "bundle",
      input: [
        "./src/core/index.ts",
        "./src/core/internal.ts",
        "./src/core/json-rpc.ts",
        "./src/core/json-rpc/internal.ts",
        "./src/core/fetch/index.ts",
        "./src/core/fetch/internal.ts",
        "./src/core/fetchdts/index.ts",
        "./src/core/openapi/index.ts",
        "./src/core/openapi/internal.ts",
        "./src/nitro/index.ts",
        "./src/nitro/internal.ts",
        "./src/nuxt/index.ts",
        "./src/nuxt/internal.ts",
      ],
      rolldown: {
        platform: "neutral",
        external: [
          /^h3-route-tools(\/|$)/,
          "@nuxt/schema",
          /^@nuxt\/nitro-v3-server\//,
          "nuxt/app",
          "vue",
          /^node:/,
        ],
      },
    },
    {
      type: "bundle",
      input: "./src/cli.ts",
      dts: false,
      rolldown: { platform: "node", external: [/^h3-route-tools(\/|$)/] },
    },
    {
      type: "transform",
      input: "./src/nitro/runtime",
      outDir: "./dist/nitro/runtime",
      filter: (file) => !file.endsWith(".d.ts"),
    },
    {
      type: "transform",
      input: "./src/nuxt/runtime",
      outDir: "./dist/nuxt/runtime",
      filter: (file) =>
        !file.endsWith(".d.ts") &&
        !file.endsWith(".json") &&
        !file.endsWith("endpoint-use-fetch.ts"),
    },
  ],
});
