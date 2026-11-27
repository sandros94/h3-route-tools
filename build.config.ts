import { defineBuildConfig } from "obuild/config";

export default defineBuildConfig({
  entries: [
    {
      type: "bundle",
      input: [
        "./src/index.ts",
        "./src/fetch/index.ts",
        "./src/fetchdts/index.ts",
        "./src/openapi/index.ts",
        "./src/rou3/index.ts",
      ],
      rolldown: {
        platform: "neutral",
        external: ["h3-route-tools/rou3"],
      },
    },
    {
      type: "bundle",
      input: ["./src/nitro/index.ts", "./src/nuxt/index.ts"],
      rolldown: {
        platform: "node",
        external: [/^h3-route-tools(\/|$)/, "@nuxt/schema", /^@nuxt\/nitro-v3-server\//],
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
      filter: (file) => !file.endsWith(".d.ts") && !file.endsWith(".json"),
    },
  ],
});
