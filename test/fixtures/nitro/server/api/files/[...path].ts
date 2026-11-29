import { defineEndpoint } from "../../../../../../src/index.ts";

export default defineEndpoint({
  method: "GET",

  handler: () => new Blob(["file"]),
});
