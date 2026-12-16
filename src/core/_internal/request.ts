import { HTTPError, requireContentType } from "h3";
import type { H3Event } from "h3";

import type { MediaType, OperationDefinition } from "../endpoint.ts";
import { runValidation } from "./execution.ts";
import { matchMediaType, resolveBodylessMediaType, toBodyKind } from "./media-type.ts";
import { createRecord } from "./object.ts";
import {
  createInvalidBodyError,
  createMissingContentTypeError,
  createUnsupportedMediaTypeError,
  validate,
} from "./validation.ts";

/** Checks the declared media types now. Reads the current request only when the endpoint asks for the validated body. */
export function createBodyReader(
  event: H3Event,
  { operation, declared }: { operation: OperationDefinition; declared: string[] },
): (() => Promise<unknown>) | undefined {
  const { body, bodyParsers, onError } = operation;
  const initialHeader = event.req.headers.get("content-type");
  const initialType = checkMediaType(event, declared);
  if (!body) return;

  const read = async () => {
    // srvx's ServerRequest extends Request. h3 retypes clone().json(), which loses workerd's generic signature.
    const req = event.req as Request;
    const type =
      initialHeader && initialHeader === req.headers.get("content-type")
        ? initialType
        : checkMediaType(event, declared);
    const key = type
      ? (matchMediaType(declared, { against: type }) as MediaType)
      : resolveBodylessMediaType(body);
    const schema = key && body[key];
    const parse = key && bodyParsers?.[key];
    if (type && !schema)
      throw createUnsupportedMediaTypeError(type, { declared: Object.keys(body) });
    const data = await runValidation(() =>
      type === undefined
        ? readEmpty(req, declared)
        : parse
          ? parse(req, event)
          : parseBody(req, type),
    );
    return schema ? validate(schema, { event, data, source: "body", onError }) : data;
  };
  let output: Promise<unknown> | undefined;
  return () => (output ??= read());
}

function checkMediaType(event: H3Event, declared: string[]): string | undefined {
  const headers = event.req.headers;
  if (headers.get("content-type")) return requireContentType(event, declared);
  const length = headers.get("content-length");
  if (headers.has("transfer-encoding") || (length !== null && length !== "0")) {
    throw createMissingContentTypeError(declared);
  }
  return undefined;
}

/** An unannounced stream can be empty. Stop at the first nonempty chunk instead of buffering the stream. */
async function readEmpty(req: Request, declared: string[]): Promise<undefined> {
  const reader = req.body?.getReader();
  if (!reader) return;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value.byteLength) {
        const refusal = createMissingContentTypeError(declared);
        void reader.cancel(refusal).catch(() => {});
        throw refusal;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function parseBody(req: Request, type: string): Promise<unknown> {
  switch (toBodyKind(type)) {
    case "json": {
      const text = await req.text();
      if (!text) return undefined;
      try {
        return JSON.parse(text);
      } catch {
        throw createInvalidBodyError("Invalid JSON body");
      }
    }
    case "urlencoded": {
      const text = await req.text();
      return text ? collectEntries(new URLSearchParams(text)) : undefined;
    }
    case "form-data": {
      try {
        return collectEntries(await req.formData());
      } catch (error) {
        throw HTTPError.isError(error) ? error : createInvalidBodyError("Invalid form data body");
      }
    }
    case "text":
      return req.text();
  }
}

/** Collects entries like h3's body parsers: a repeated key becomes an array of its values. */
function collectEntries(entries: Iterable<[string, unknown]>): Record<string, unknown> {
  const collected = createRecord<unknown>();
  for (const [key, value] of entries) {
    const previous = collected[key];
    if (!Object.hasOwn(collected, key)) collected[key] = value;
    else if (Array.isArray(previous)) previous.push(value);
    else collected[key] = [previous, value];
  }
  return collected;
}
