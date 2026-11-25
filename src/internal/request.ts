import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError } from "h3";
import type { H3Event } from "h3";

import type { ValidationErrorHook } from "../endpoint.ts";
import type { BodyKind } from "./media-type.ts";
import { invalidBody, missingContentType, validate } from "./validate.ts";

type ServerRequest = H3Event["req"];

/**
 * How a request body is validated: the schema of its media type, the {@link BodyKind} of that
 * media type (`undefined` for a request without `Content-Type`), and the declared media types.
 *
 * @example
 * const gate: BodyGate = { schema: Issue, kind: "json", declared: ["application/json"], onError };
 */
export interface BodyGate {
  readonly schema: StandardSchemaV1;
  readonly kind: BodyKind | undefined;
  readonly declared: readonly string[];
  readonly onError: ValidationErrorHook | undefined;
}

type Readers = {
  [K in "json" | "text" | "formData" | "arrayBuffer" | "bytes" | "blob"]: () => Promise<unknown>;
};

const decoder = new TextDecoder();

/**
 * Wraps a request so that its body is validated when read, once, whatever the reader:
 *
 * - `json()` resolves to the schema OUTPUT of a JSON body
 * - `text()` and `formData()` resolve to the original body, once it is valid
 * - `arrayBuffer()`, `bytes()` and `blob()` resolve to the raw, unvalidated body
 * - `clone()` is a copy wrapped alike
 * - `body` is the raw stream, which bypasses every reader above
 *
 * @example
 * event.req = validatedRequest(event.req, { schema: Issue, kind: "json", declared, onError });
 */
export function validatedRequest(req: ServerRequest, gate: BodyGate): ServerRequest {
  const contentType = req.headers.get("content-type") ?? "";
  let bytes: Promise<ArrayBuffer> | undefined;
  let text: Promise<string> | undefined;
  let form: Promise<FormData> | undefined;
  let output: Promise<unknown> | undefined;

  const readBytes = () => (bytes ??= req.arrayBuffer());
  const readText = () => (text ??= readBytes().then((buffer) => decoder.decode(buffer)));
  const readForm = () =>
    (form ??= readBytes()
      .then((buffer) =>
        new Response(buffer, { headers: { "content-type": contentType } }).formData(),
      )
      .catch((error: unknown) => {
        throw HTTPError.isError(error) ? error : invalidBody("Invalid form data body");
      }));

  const parse = async (): Promise<unknown> => {
    switch (gate.kind) {
      case undefined: {
        if ((await readBytes()).byteLength > 0) throw missingContentType(gate.declared);
        return undefined;
      }
      case "json": {
        const body = await readText();
        if (!body) return undefined;
        try {
          return JSON.parse(body);
        } catch {
          throw invalidBody("Invalid JSON body");
        }
      }
      case "urlencoded": {
        const body = await readText();
        return body ? collectEntries(new URLSearchParams(body)) : undefined;
      }
      case "form-data": {
        return collectEntries(await readForm());
      }
      case "text": {
        return readText();
      }
    }
  };
  const validated = () =>
    (output ??= parse().then((data) =>
      validate(gate.schema, { data, source: "body", onError: gate.onError }),
    ));

  const readers: Readers = {
    json: () =>
      gate.kind === "json" || gate.kind === undefined
        ? validated()
        : Promise.reject(invalidBody("Invalid JSON body")),
    text: () => validated().then(readText),
    formData: () => validated().then(readForm),
    arrayBuffer: () => readBytes().then((buffer) => buffer.slice(0)),
    bytes: () => readBytes().then((buffer) => new Uint8Array(buffer.slice(0))),
    blob: () => readBytes().then((buffer) => new Blob([buffer], { type: contentType })),
  };

  const clone = () => validatedRequest(req.clone(), gate);
  const bound = new WeakMap<Function, Function>();
  return new Proxy(req, {
    get(target, prop) {
      if (typeof prop === "string" && Object.hasOwn(readers, prop)) {
        return readers[prop as keyof Readers];
      }
      if (prop === "clone") return clone;
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      let method = bound.get(value);
      if (method === undefined) {
        method = value.bind(target) as Function;
        bound.set(value, method);
      }
      return method;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}

/** Collects entries like h3's body parsers: a repeated key becomes an array of its values. */
function collectEntries(entries: Iterable<[string, unknown]>): Record<string, unknown> {
  const parsed: Record<string, unknown> = Object.create(null);
  for (const [key, value] of entries) {
    const previous = parsed[key];
    if (!Object.hasOwn(parsed, key)) parsed[key] = value;
    else if (Array.isArray(previous)) previous.push(value);
    else parsed[key] = [previous, value];
  }
  return parsed;
}
