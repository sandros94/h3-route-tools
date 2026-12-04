import type { StandardSchemaV1 } from "@standard-schema/spec";
import { HTTPError } from "h3";
import type { H3Event } from "h3";

import type { ValidationErrorHook } from "../endpoint.ts";
import type { BodyKind } from "./media-type.ts";
import { createRecord, isPlainObject } from "./object.ts";
import {
  createInvalidBodyError,
  createMissingContentTypeError,
  createUnsupportedMediaTypeError,
  validate,
} from "./validation.ts";

type ServerRequest = H3Event["req"];

const utf8Decoder = new TextDecoder();

const bodyOutputs = new WeakMap<ServerRequest, () => Promise<unknown>>();

/**
 * How a request body is validated, one of:
 *
 * - a schema gate: the schema of the matched media type (none for a request without `Content-Type` to an operation declaring only raw media types), its {@link BodyKind} (`undefined` for a request without `Content-Type`) and the declared media types, which a `415` lists
 * - a raw gate (`kind: "raw"`) for a media type declared under `raw.body`: the request media type and the media types with a schema, which the `415` of a parsing reader lists
 *
 * @example
 * const gate: BodyGate = { schema: Issue, kind: "json", declared: ["application/json"], onError };
 * const raw: BodyGate = { kind: "raw", type: "application/octet-stream", declared: ["application/json"] };
 */
export type BodyGate =
  | {
      readonly kind: BodyKind | undefined;
      readonly schema: StandardSchemaV1 | undefined;
      readonly declared: readonly string[];
      readonly onError: ValidationErrorHook | undefined;
    }
  | { readonly kind: "raw"; readonly type: string; readonly declared: readonly string[] };

/**
 * Makes `event.req` validate its body by `gate`: the request and every request later assigned to `event.req` (as h3's `assertBodySize` assigns its size-limited one) are wrapped by {@link withValidatedBody}.
 *
 * @example
 * gateRequest(event, { schema: Issue, kind: "json", declared, onError });
 */
export function gateRequest(event: H3Event, gate: BodyGate): void {
  let req = withValidatedBody(event.req, gate);
  Object.defineProperty(event, "req", {
    configurable: true,
    enumerable: true,
    get: () => req,
    set: (value: ServerRequest) => {
      req = withValidatedBody(value, gate);
    },
  });
}

/**
 * Reads the body OUTPUT of a request wrapped by {@link withValidatedBody}, validated once with its readers: the OUTPUT of the schema of the matched media type, a `415` for a media type declared under `raw.body`.
 *
 * @example
 * const issue = await readBodyOutput(event.req);
 */
export function readBodyOutput(req: ServerRequest): Promise<unknown> {
  const readOutput = bodyOutputs.get(req);
  return readOutput ? readOutput() : Promise.reject(new TypeError("The request validates no body"));
}

// #region internal

/** A stream reading `source` on demand, which errors with a `415` on its first non-empty chunk. */
function refuseBytes(
  source: ReadableStream<Uint8Array>,
  declared: readonly string[],
): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        reader ??= source.getReader();
        const { done, value } = await reader.read();

        if (done) {
          controller.close();
        } else if (value.byteLength > 0) {
          const refusal = createMissingContentTypeError(declared);
          controller.error(refusal);
          await reader.cancel(refusal);
        } else {
          controller.enqueue(value);
        }
      },
      cancel: (reason) => (reader ? reader.cancel(reason) : source.cancel(reason)),
    },
    { highWaterMark: 0 },
  );
}

type Readers = {
  [K in "json" | "text" | "formData" | "arrayBuffer" | "bytes" | "blob"]: () => Promise<unknown>;
};

/**
 * Wraps a request so that its body is validated when read, once, whatever the reader:
 *
 * - `json()` resolves to the schema OUTPUT of a JSON body, or of a request without a body, which it rejects with a `400` when no schema validates it
 * - `text()` resolves to the schema OUTPUT of a text body, `formData()` to a `FormData` of the schema OUTPUT of a form body, and both refuse an OUTPUT of another shape
 * - `text()` resolves to the original text of a body of another kind, once it is valid, and `formData()` rejects such a body with a `400`, as h3's `readBody` does
 * - `arrayBuffer()`, `bytes()` and `blob()` resolve to the raw, unvalidated body
 * - `clone()` is a copy wrapped alike
 * - `body` is the raw stream, which bypasses every reader above, and refuses the bytes it reads alike for a request without `Content-Type`
 *
 * Under a raw gate, `json()`, `text()` and `formData()` reject with a `415`. A request without `Content-Type` holds no body: every reader rejects the bytes it reads with a `415`, as a request announcing them with `Content-Length` or `Transfer-Encoding` is refused before its handler runs.
 *
 * @example
 * event.req = withValidatedBody(event.req, { schema: Issue, kind: "json", declared, onError });
 */
function withValidatedBody(req: ServerRequest, gate: BodyGate): ServerRequest {
  const contentType = req.headers.get("content-type") ?? "";
  let bytes: Promise<ArrayBuffer> | undefined;
  // A request without `Content-Type` holds no body: bytes read from it are refused, by every reader
  const readBytes = () =>
    (bytes ??= req.arrayBuffer().then((buffer) => {
      if (gate.kind === undefined && buffer.byteLength > 0) {
        throw createMissingContentTypeError(gate.declared);
      }

      return buffer;
    }));

  let parsingReaders: Pick<Readers, "json" | "text" | "formData">;
  let readOutput: () => Promise<unknown>;
  if (gate.kind === "raw") {
    const refuse = () =>
      Promise.reject(createUnsupportedMediaTypeError(gate.type, { declared: gate.declared }));
    parsingReaders = { json: refuse, text: refuse, formData: refuse };
    readOutput = refuse;
  } else {
    let text: Promise<string> | undefined;
    let form: Promise<FormData> | undefined;
    let output: Promise<unknown> | undefined;
    const readText = () => (text ??= readBytes().then((buffer) => utf8Decoder.decode(buffer)));
    const readForm = () =>
      (form ??= readBytes()
        .then((buffer) =>
          new Response(buffer, { headers: { "content-type": contentType } }).formData(),
        )
        .catch((error: unknown) => {
          throw HTTPError.isError(error) ? error : createInvalidBodyError("Invalid form data body");
        }));

    const readParsedBody = async (): Promise<unknown> => {
      switch (gate.kind) {
        case undefined: {
          await readBytes();
          return undefined;
        }
        case "json": {
          const bodyText = await readText();
          if (!bodyText) return undefined;

          try {
            return JSON.parse(bodyText);
          } catch {
            throw createInvalidBodyError("Invalid JSON body");
          }
        }
        case "urlencoded": {
          const bodyText = await readText();
          return bodyText ? collectEntries(new URLSearchParams(bodyText)) : undefined;
        }
        case "form-data": {
          return collectEntries(await readForm());
        }
        case "text": {
          return readText();
        }
      }
    };

    readOutput = () =>
      (output ??= readParsedBody().then((data) =>
        gate.schema ? validate(gate.schema, { data, source: "body", onError: gate.onError }) : data,
      ));

    parsingReaders = {
      json: () => {
        if (gate.kind === "json" || (gate.kind === undefined && gate.schema)) return readOutput();

        // Without a schema, a request without a body rejects as Fetch's `json()` rejects an empty one, unannounced bytes with their `415` first
        const refusal = createInvalidBodyError("Invalid JSON body");
        return gate.kind === undefined
          ? readBytes().then(() => Promise.reject(refusal))
          : Promise.reject(refusal);
      },
      // A text body resolves to its OUTPUT when a string, any other body to its original text once valid
      text: () =>
        readOutput().then((data) => {
          if (gate.kind !== "text") return readText();
          if (typeof data === "string") return data;

          throw new TypeError(
            "req.text(): the body OUTPUT is not a string: read it with getEndpointInput(event).body()",
          );
        }),
      // A form body resolves to a new `FormData` of its OUTPUT fields, a list as a repeated field
      formData: () =>
        readOutput().then((data) => {
          if (gate.kind !== "form-data" && gate.kind !== "urlencoded") return readForm();
          const refusal = new TypeError(
            "req.formData(): the body OUTPUT is not form fields (strings, files or lists of them): read it with getEndpointInput(event).body()",
          );
          const fields = new FormData();
          if (data === undefined) return fields;
          if (!isPlainObject(data)) throw refusal;

          for (const [name, field] of Object.entries(data)) {
            if (field === undefined) continue;

            for (const value of Array.isArray(field) ? field : [field]) {
              if (typeof value === "string") fields.append(name, value);
              else if (value instanceof Blob) fields.append(name, value);
              else throw refusal;
            }
          }

          return fields;
        }),
    };
  }

  const readers: Readers = {
    ...parsingReaders,
    arrayBuffer: () => readBytes().then((buffer) => buffer.slice(0)),
    bytes: () => readBytes().then((buffer) => new Uint8Array(buffer.slice(0))),
    blob: () => readBytes().then((buffer) => new Blob([buffer], { type: contentType })),
  };

  // Without `Content-Type`, the stream refuses the first bytes it reads, keeping the source unlocked until then
  let guardedBody: ReadableStream<Uint8Array> | null | undefined;
  const readBody = () =>
    gate.kind === undefined
      ? (guardedBody ??= req.body && refuseBytes(req.body, gate.declared))
      : req.body;

  const clone = () => withValidatedBody(req.clone(), gate);
  const boundMethods = new WeakMap<Function, Function>();
  const proxy = new Proxy(req, {
    get(target, prop) {
      if (typeof prop === "string" && Object.hasOwn(readers, prop)) {
        return readers[prop as keyof Readers];
      }

      if (prop === "clone") return clone;
      if (prop === "body") return readBody();

      const property: unknown = Reflect.get(target, prop, target);
      if (typeof property !== "function") return property;

      let boundMethod = boundMethods.get(property);
      if (boundMethod === undefined) {
        boundMethod = property.bind(target) as Function;
        boundMethods.set(property, boundMethod);
      }

      return boundMethod;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
  bodyOutputs.set(proxy, readOutput);

  return proxy;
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

// #endregion
