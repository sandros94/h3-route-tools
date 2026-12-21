import { EventStream, HTTPError, isCorsOriginAllowed } from "h3";
import type { H3Event } from "h3";

import type { JSONRPCOptions } from "../json-rpc.ts";
import { isMediaTypeKey, toBodyKind } from "./media-type.ts";

export interface Reply {
  readonly text: string;
  readonly status?: number;
}

/** A channel belongs to one request. The first notification commits HTTP 200. */
export interface ProtocolChannel {
  /** Open the stream even if the first notification is not ready yet. */
  start(): void;
  /** Send a related JSON-RPC notification, opening the stream if necessary. */
  notify(method: string, params: Record<string, unknown>): Promise<void>;
}

export function checkOrigin(event: H3Event, allowed: JSONRPCOptions["allowedOrigins"]): void {
  const origin = event.req.headers.get("origin");
  if (origin === null) return;
  const policy = allowed ?? event.url.origin;
  if (
    !isCorsOriginAllowed(origin, {
      origin: typeof policy === "string" && policy !== "*" ? [policy] : policy,
    })
  ) {
    throw new HTTPError({ status: 403, message: "Origin not allowed" });
  }
}

export function checkJSONRequest(event: H3Event): void {
  if (event.req.method !== "POST") {
    throw new HTTPError({ status: 405, headers: { allow: "POST" } });
  }
  const type = event.req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (
    !type ||
    !isMediaTypeKey(type) ||
    (type !== "application/json-rpc" && toBodyKind(type) !== "json")
  ) {
    throw new HTTPError({ status: 415 });
  }
}

export function jsonResponse(reply: Reply): Response {
  return new Response(reply.text, {
    status: reply.status ?? 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** Race completion against opening, not against the first write. The writer needs a reader. */
export function streamResponse(
  event: H3Event,
  run: (channel: ProtocolChannel, signal: AbortSignal) => Promise<Reply | undefined>,
): Promise<Response | EventStream> {
  const opened = Promise.withResolvers<EventStream>();
  const closed = new AbortController();
  const signal = AbortSignal.any([event.req.signal, closed.signal]);
  let stream: EventStream | undefined;
  let finished = false;

  function start() {
    if (stream || finished || signal.aborted) return;
    stream = new EventStream(event);
    stream.onClosed(() => {
      if (!finished) closed.abort();
    });
    signal.addEventListener(
      "abort",
      () => {
        void stream?.close();
      },
      { once: true },
    );
    opened.resolve(stream);
  }

  const channel: ProtocolChannel = {
    start,
    async notify(method, params) {
      if (finished || signal.aborted) return;
      const frame = JSON.stringify({ jsonrpc: "2.0", method, params });
      start();
      await stream?.push(frame);
    },
  };

  async function complete(): Promise<Response | EventStream> {
    try {
      const reply = await run(channel, signal);
      finished = true;
      if (!stream) {
        if (reply) return jsonResponse(reply);
        // Single-request protocols do not handle notifications. Never execute them as requests.
        return new Response(null, { status: 400 });
      }
      if (reply && !signal.aborted) await stream.push(reply.text);
      return stream;
    } finally {
      finished = true;
      await stream?.close();
    }
  }

  return Promise.race([opened.promise, complete()]);
}
