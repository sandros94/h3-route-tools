/*
 * The h3 app of the runtime matrix, built on `dist/`: `serve.mjs` serves it on node, bun and
 * deno, `worker.mjs` on workerd. Run `pnpm build` first.
 */
import { H3, bodyLimit, readBody } from "h3";
import { z } from "zod";

import { defineEndpoint, getEndpointInput } from "../../dist/index.mjs";

const Params = z.object({ id: z.coerce.number().int() });
const Query = z.object({
  limit: z.coerce.number().max(50).default(20),
  tag: z.array(z.string()).optional(),
});
const TenantHeaders = z.object({ "x-tenant": z.string() });
const NewIssue = z.object({
  title: z.string().min(1),
  due: z.iso.date().transform((s) => new Date(s)),
});
const Upload = z.object({ title: z.string(), tags: z.array(z.string()), file: z.instanceof(File) });
const Event = z.object({ type: z.string(), amount: z.number() });
const Item = z.object({ id: z.number().max(10), title: z.string() });

export const app = new H3()
  .get(
    "/issues/:id",
    defineEndpoint({
      method: "GET",
      validate: { params: Params, query: Query, headers: TenantHeaders },

      handler: (event) => {
        const { params, query, headers } = getEndpointInput(event);

        return { params, query, headers, raw: event.context.params };
      },
    }),
  )
  .all(
    "/issues",
    defineEndpoint({
      method: "POST",
      validate: { body: NewIssue },

      handler: async (event) => {
        const issue = await event.req.json();

        return {
          dueIsDate: issue.due instanceof Date,
          text: await event.req.text(),
          readBody: await readBody(event),
          again: (await event.req.json()).title,
          request: event.req instanceof Request,
          method: event.req.method,
        };
      },
    }),
  )
  .post(
    "/uploads",
    defineEndpoint({
      method: "POST",
      validate: { body: { "multipart/form-data": Upload } },

      handler: async (event) => {
        const form = await event.req.formData();
        const file = form.get("file");

        return { tags: form.getAll("tags"), name: file.name, content: await file.text() };
      },
    }),
  )
  .post(
    "/search",
    defineEndpoint({
      method: "POST",
      validate: {
        body: { "application/x-www-form-urlencoded": z.object({ tag: z.array(z.string()) }) },
      },

      handler: (event) => readBody(event),
    }),
  )
  .post(
    "/webhook",
    defineEndpoint({
      method: "POST",
      validate: { body: Event },

      handler: async (event) => {
        const text = await event.req.text();
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        const hash = [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("");

        return { hash, event: await event.req.json() };
      },
    }),
  )
  .post(
    "/clone",
    defineEndpoint({
      method: "POST",
      validate: { body: NewIssue },

      handler: async (event) => {
        const clone = event.req.clone();

        return { dueIsDate: (await clone.json()).due instanceof Date, text: await clone.text() };
      },
    }),
  )
  .post(
    "/raw",
    defineEndpoint({
      method: "POST",
      validate: { body: Event },

      handler: async (event) => (await event.req.arrayBuffer()).byteLength,
    }),
  )
  .post(
    "/limited",
    defineEndpoint({
      method: "POST",
      validate: { body: z.object({ a: z.string() }) },

      middleware: [bodyLimit(8)],

      handler: (event) => event.req.json(),
    }),
  )
  .post(
    "/stream",
    defineEndpoint({
      method: "POST",
      raw: { body: { "application/octet-stream": true } },

      handler: async (event) => (await event.req.arrayBuffer()).byteLength,
    }),
  )
  .all(
    "/items/:id",
    defineEndpoint({
      validate: { params: Params },

      get: {
        validate: { response: Item },
        handler: (event) => ({ id: event.context.validated.params.id, title: "item", secret: "x" }),
      },
      patch: { handler: (event) => ({ patched: event.context.validated.params.id }) },
    }),
  )
  .get(
    "/export",
    defineEndpoint({
      method: "GET",
      validate: { response: Item },
      raw: { response: { 200: { "application/x-ndjson": true } } },

      handler: (event) => {
        if (!event.url.searchParams.has("ndjson")) return { id: 99, title: "too big" };

        event.res.headers.set("content-type", "application/x-ndjson");

        return new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"id":99}\n'));
            controller.close();
          },
        });
      },
    }),
  );
