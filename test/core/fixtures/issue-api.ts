import { type } from "arktype";
import { z } from "zod";

import { defineEndpoint } from "../../../src/core/index.ts";

export const Params = z.object({ id: z.coerce.number().int() });
export const Headers = z.object({ "x-tenant": z.string().transform((s) => s.toUpperCase()) });
export const Body = z.object({
  title: z.string(),
  due: z.iso.date().transform((s) => new Date(s)),
});
export const NotFound = z.object({ message: z.string() });

export const ProjectParams = z.object({ id: z.string().min(1) });
export const NewIssue = type({ "title": "string > 0", "priority?": "'low' | 'high'" });
export const Issue = z.object({ id: z.number(), title: z.string(), createdAt: z.date() });

export const ping = defineEndpoint({ handler: () => "pong" as const });
