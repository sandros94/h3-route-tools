/*
 * The h3 app of the runtime matrix, built on `dist/`: `serve.mjs` serves it on node, bun and
 * deno, `worker.mjs` on workerd. Run `pnpm build` first.
 */
import { H3, bodyLimit } from "h3";
import { z } from "zod";

import { defineEndpoint, getEndpointInput } from "../../../dist/core/index.mjs";
import { defineJSONRPCEndpoint, defineJSONRPCMethod } from "../../../dist/core/json-rpc.mjs";
import { defineErrors, defineProtocol } from "../../../dist/core/json-rpc/internal.mjs";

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

const Fault = defineErrors({ missing: { code: -32020, message: "Missing token", status: 400 } });
const rpc = defineProtocol({
  errors: Fault,
  validID: Number.isInteger,
  inspect({ params }) {
    return params?.token === undefined
      ? new Fault("missing")
      : { protocol: { token: params.token } };
  },
});

export const app = new H3()
  .post(
    "/rpc/stream",
    rpc.endpoint({
      methods: {
        lookup: rpc.method({
          validate: { params: Params },
          async handler({ protocol, channel, params }) {
            await channel.notify("progress", { token: protocol.token });
            return params.id;
          },
        }),
      },
    }),
  )
  .post(
    "/rpc",
    defineJSONRPCEndpoint({
      methods: {
        lookup: defineJSONRPCMethod({
          validate: {
            params: Params,
            result: Item.transform(({ id, title }) => [id, title]),
          },
          handler: async ({ params }) => ({ id: params.id, title: "Issue" }),
        }),
      },
    }),
  )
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
        const issue = await event.validated.body();
        return {
          dueIsDate: issue.due instanceof Date,
          again: (await getEndpointInput(event).body()).title,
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
        const { tags, file } = await event.validated.body();
        return { tags, name: file.name, content: await file.text() };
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

      handler: (event) => event.validated.body(),
    }),
  )
  .post(
    "/webhook",
    defineEndpoint({
      method: "POST",
      validate: {
        body: {
          "application/json": {
            schema: Event,
            async parse(req, event) {
              if (req !== event.req || "validated" in event)
                throw new Error("Expected the original event");
              const bytes = await req.arrayBuffer();
              const digest = await crypto.subtle.digest("SHA-256", bytes);
              event.context.hash = [...new Uint8Array(digest)]
                .map((byte) => byte.toString(16).padStart(2, "0"))
                .join("");
              return JSON.parse(new TextDecoder().decode(bytes));
            },
          },
        },
      },

      middleware: [
        async (event) => {
          await event.validated.body();
        },
      ],

      handler: async (event) => ({ hash: event.context.hash, event: await event.validated.body() }),
    }),
  )
  .post(
    "/clone",
    defineEndpoint({
      method: "POST",
      validate: { body: NewIssue },

      handler: async (event) => {
        const clone = event.req.clone();
        return {
          dueIsDate: (await clone.json()).due instanceof Date,
          text: await event.req.text(),
        };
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

      handler: (event) => event.validated.body(),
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
        handler: (event) => ({ id: event.validated.params.id, title: "item", secret: "x" }),
      },
      patch: { handler: (event) => ({ patched: event.validated.params.id }) },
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
