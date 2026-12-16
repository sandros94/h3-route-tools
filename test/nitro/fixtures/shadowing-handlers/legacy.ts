import { defineHandler } from "nitro/h3";

export default defineHandler((event) =>
  event.url.pathname.startsWith("/legacy/") ? "legacy" : new Response(null, { status: 404 }),
);
