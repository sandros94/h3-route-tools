import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError } from "h3";
import type { H3Event } from "h3";

import type { ValidationErrorHook } from "../endpoint.ts";
import type { BodyKind } from "./media-type.ts";
import { createRecord } from "./object.ts";
import { invalidBody, missingContentType, unsupportedMediaType, validate } from "./validate.ts";

type ServerRequest = H3Event["req"];

/**
 * How a request body is validated, one of:
 *
 * - a schema gate: the schema of the matched media type, its {@link BodyKind} (`undefined` for a request without `Content-Type`) and the declared media types, which a `415` lists
 * - a raw gate (`kind: "raw"`) for a media type declared under `raw.body`: the request media type and the media types with a schema, which the `415` of a parsing reader lists
 *
 * @example
 * const gate: BodyGate = { schema: Issue, kind: "json", declared: ["application/json"], onError };
 * const raw: BodyGate = { kind: "raw", type: "application/octet-stream", declared: ["application/json"] };
 */
export type BodyGate =
  | {
      readonly kind: BodyKind | undefined;
      readonly schema: StandardSchemaV1;
      readonly declared: readonly string[];
      readonly onError: ValidationErrorHook | undefined;
    }
  | { readonly kind: "raw"; readonly type: string; readonly declared: readonly string[] };

type Readers = {
  [K in "json" | "text" | "formData" | "arrayBuffer" | "bytes" | "blob"]: () => Promise<unknown>;
};

type ParsingReaders = Pick<Readers, "json" | "text" | "formData">;

type GatedReaders = { readers: ParsingReaders; output: () => Promise<unknown> };

const decoder = new TextDecoder();

const outputs = new WeakMap<ServerRequest, () => Promise<unknown>>();

/**
 * Makes `event.req` validate its body by `gate`: the request and every request later assigned to `event.req` (as h3's `assertBodySize` assigns its size-limited one) are wrapped by {@link validatedRequest}.
 *
 * @example
 * gateRequest(event, { schema: Issue, kind: "json", declared, onError });
 */
export function gateRequest(event: H3Event, gate: BodyGate): void {
  let req = validatedRequest(event.req, gate);
  Object.defineProperty(event, "req", {
    configurable: true,
    enumerable: true,
    get: () => req,
    set: (value: ServerRequest) => {
      req = validatedRequest(value, gate);
    },
  });
}

/**
 * Wraps a request so that its body is validated when read, once, whatever the reader:
 *
 * - `json()` resolves to the schema OUTPUT of a JSON body
 * - `text()` resolves to the schema OUTPUT of a text body, `formData()` to a `FormData` of the schema OUTPUT of a form body, and both refuse an OUTPUT of another shape
 * - `text()` resolves to the original text of a body of another kind, once it is valid, and `formData()` rejects such a body with a `400`, as h3's `readBody` does
 * - `arrayBuffer()`, `bytes()` and `blob()` resolve to the raw, unvalidated body
 * - `clone()` is a copy wrapped alike
 * - `body` is the raw stream, which bypasses every reader above
 *
 * Under a raw gate, `json()`, `text()` and `formData()` reject with a `415`.
 *
 * @example
 * event.req = validatedRequest(event.req, { schema: Issue, kind: "json", declared, onError });
 */
export function validatedRequest(req: ServerRequest, gate: BodyGate): ServerRequest {
  const contentType = req.headers.get("content-type") ?? "";
  let bytes: Promise<ArrayBuffer> | undefined;
  const readBytes = () => (bytes ??= req.arrayBuffer());

  const gated =
    gate.kind === "raw" ? rawReaders(gate) : schemaReaders(gate, { contentType, readBytes });
  const readers: Readers = {
    ...gated.readers,
    arrayBuffer: () => readBytes().then((buffer) => buffer.slice(0)),
    bytes: () => readBytes().then((buffer) => new Uint8Array(buffer.slice(0))),
    blob: () => readBytes().then((buffer) => new Blob([buffer], { type: contentType })),
  };

  const clone = () => validatedRequest(req.clone(), gate);
  const bound = new WeakMap<Function, Function>();
  const proxy = new Proxy(req, {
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
  outputs.set(proxy, gated.output);
  return proxy;
}

/**
 * Reads the body OUTPUT of a request wrapped by {@link validatedRequest}, validated once with its readers: the OUTPUT of the schema of the matched media type, a `415` for a media type declared under `raw.body`.
 *
 * @example
 * const issue = await bodyOutput(event.req);
 */
export function bodyOutput(req: ServerRequest): Promise<unknown> {
  const output = outputs.get(req);
  return output ? output() : Promise.reject(new TypeError("The request validates no body"));
}

function rawReaders({ type, declared }: Extract<BodyGate, { kind: "raw" }>): GatedReaders {
  const refuse = () => Promise.reject(unsupportedMediaType(type, { declared }));
  return { readers: { json: refuse, text: refuse, formData: refuse }, output: refuse };
}

function schemaReaders(
  gate: Exclude<BodyGate, { kind: "raw" }>,
  { contentType, readBytes }: { contentType: string; readBytes: () => Promise<ArrayBuffer> },
): GatedReaders {
  let text: Promise<string> | undefined;
  let form: Promise<FormData> | undefined;
  let output: Promise<unknown> | undefined;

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

  return {
    readers: {
      json: () =>
        gate.kind === "json" || gate.kind === undefined
          ? validated()
          : Promise.reject(invalidBody("Invalid JSON body")),
      text: () => validated().then(gate.kind === "text" ? textOutput : readText),
      formData: () =>
        validated().then(
          gate.kind === "form-data" || gate.kind === "urlencoded" ? formOutput : readForm,
        ),
    },
    output: validated,
  };
}

/** The OUTPUT of a text body schema as `text()` resolves to it: a string, else the reader refuses. */
function textOutput(output: unknown): string {
  if (typeof output === "string") return output;
  throw new TypeError(
    "req.text(): the body OUTPUT is not a string: read it with getEndpointInput(event).body()",
  );
}

/** The OUTPUT of a form body schema as `formData()` resolves to it: a new `FormData` of its fields, else the reader refuses. */
function formOutput(output: unknown): FormData {
  const form = output === undefined ? new FormData() : formOf(output);
  if (form) return form;
  throw new TypeError(
    "req.formData(): the body OUTPUT is not form fields (strings, files or lists of them): read it with getEndpointInput(event).body()",
  );
}

/** A `FormData` of a plain object's fields: a list as a repeated field, an `undefined` field left out. `undefined` when a value is no string or `Blob`. */
function formOf(output: unknown): FormData | undefined {
  if (typeof output !== "object" || output === null) return undefined;
  const prototype: unknown = Object.getPrototypeOf(output);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const form = new FormData();
  for (const [name, field] of Object.entries(output)) {
    if (field === undefined) continue;
    for (const value of Array.isArray(field) ? field : [field]) {
      if (typeof value === "string") form.append(name, value);
      else if (value instanceof Blob) form.append(name, value);
      else return undefined;
    }
  }
  return form;
}

/** Collects entries like h3's body parsers: a repeated key becomes an array of its values. */
function collectEntries(entries: Iterable<[string, unknown]>): Record<string, unknown> {
  const parsed = createRecord<unknown>();
  for (const [key, value] of entries) {
    const previous = parsed[key];
    if (!Object.hasOwn(parsed, key)) parsed[key] = value;
    else if (Array.isArray(previous)) previous.push(value);
    else parsed[key] = [previous, value];
  }
  return parsed;
}
