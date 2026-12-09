import { defineHandler, getQuery, readBody } from "nitro/h3";

export default defineHandler(async (event) => {
  const body = await readBody<{ message?: string }>(event);
  const { page } = getQuery(event);

  event.res.status = 201;

  return {
    page: typeof page === "string" ? page : "/",
    words: body?.message?.split(/\s+/).filter(Boolean).length ?? 0,
    client: event.req.headers.get("x-client") ?? "unknown",
  };
});
