import { H3 } from "nitro/h3";

import { routes } from "../../lib/api.ts";

export { routes as endpoints };

export default new H3().register(routes);
