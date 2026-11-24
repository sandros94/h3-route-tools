import { defineBuildConfig } from "obuild/config";

export default defineBuildConfig({
  entries: [
    {
      type: "bundle",
      input: ["./src/index.ts", "./src/fetch/index.ts", "./src/openapi/index.ts"],
      rolldown: {
        platform: "neutral",
      },
    },
  ],
});
