import { H3 } from "nitro/h3";

export default new H3().get("/subapp", () => "sub");
