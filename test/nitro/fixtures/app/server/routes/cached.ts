import { defineCachedHandler } from "nitro/cache";

export default defineCachedHandler(() => ({ cached: true }));
