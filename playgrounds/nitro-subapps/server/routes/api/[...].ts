import { H3 } from "nitro/h3";

import { routes } from "../../lib/api.ts";

export default new H3().register(routes);
