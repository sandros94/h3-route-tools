import { createHmac } from "node:crypto";
import { deepStrictEqual } from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { openAPIErrors } from "../../test/openapi/oas-validator.ts";

const base = process.env.BASE_URL ?? "http://localhost:3000";
const secret = process.env.WEBHOOK_SECRET ?? "whsec_dev";

const checks: [name: string, run: () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => checks.push([name, run]);

function upload(file: Blob, name: string, tags: string[]): RequestInit {
  const form = new FormData();
  form.append("file", file, name);
  form.append("description", "Signed contract");
  for (const tag of tags) form.append("tags", tag);
  return { method: "POST", body: form };
}

function signed(raw: string, { signedRaw = raw } = {}): RequestInit {
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac("sha256", secret).update(`${timestamp}.${signedRaw}`).digest("hex");
  return {
    method: "POST",
    headers: { "content-type": "application/json", "x-signature": `t=${timestamp},v1=${digest}` },
    body: raw,
  };
}

async function call(path: string, init?: RequestInit) {
  const res = await fetch(new URL(path, base), init);
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, body: type.includes("json") ? await res.json() : await res.text() };
}

const pdf = new Blob(["%PDF-1.7 contract"], { type: "application/pdf" });
let uploadedId = "";

check("multipart upload with repeated tags", async () => {
  const { status, body } = await call("/attachments", upload(pdf, "contract.pdf", ["legal", "q4"]));
  deepStrictEqual(
    [status, body.tags, body.size, body.type],
    [201, ["legal", "q4"], 17, "application/pdf"],
  );
  uploadedId = body.id;
});

check("a single tag is a string, also accepted", async () => {
  const { status, body } = await call("/attachments", upload(pdf, "one.pdf", ["legal"]));
  deepStrictEqual([status, body.tags], [201, ["legal"]]);
});

check("a disallowed file type is a 400", async () => {
  const exe = new Blob(["MZ"], { type: "application/x-msdownload" });
  const { status, body } = await call("/attachments", upload(exe, "setup.exe", []));
  deepStrictEqual([status, body.data.issues[0].message], [400, "The file type is not allowed"]);
});

check("an oversized upload is a 413", async () => {
  const big = new Blob([new Uint8Array(3 * 1024 * 1024)], { type: "application/pdf" });
  deepStrictEqual((await call("/attachments", upload(big, "big.pdf", []))).status, 413);
});

check("a JSON upload is a 415", async () => {
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
  deepStrictEqual((await call("/attachments", init)).status, 415);
});

check("the stored file downloads byte for byte", async () => {
  const { status, body } = await call(`/attachments/${uploadedId}/content`);
  deepStrictEqual([status, body], [200, "%PDF-1.7 contract"]);
  const listed = await call("/attachments?tag=q4");
  deepStrictEqual(listed.body.length, 1);
});

const deliveries: unknown[] = [];
const receiver = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    deliveries.push(JSON.parse(body));
    res.end();
  });
});
await new Promise<void>((resolve) => receiver.listen(0, resolve));
const hook = `http://localhost:${(receiver.address() as AddressInfo).port}/hook`;

check("a subscriber registers for invoice.updated", async () => {
  const init = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: hook }),
  };
  const { status, body } = await call("/webhook-subscriptions", init);
  deepStrictEqual([status, body.url], [201, hook]);
});

const rawEvent = `{
  "id": "evt_1",   "type": "payment.succeeded", "created": ${Math.floor(Date.now() / 1000)},
  "data": { "invoiceId": "inv_1001", "amount": 4200, "currency": "EUR", "memo": "caffè ☕" }
}
`;

check("a webhook signed over the raw text verifies", async () => {
  const { status, body } = await call("/webhooks/payments", signed(rawEvent));
  deepStrictEqual([status, body.invoice?.status], [200, "paid"]);
});

check("the subscriber receives invoice.updated", async () => {
  for (let attempt = 0; attempt < 20 && deliveries.length === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  deepStrictEqual(deliveries, [
    {
      type: "invoice.updated",
      invoice: { id: "inv_1001", status: "paid", amount: 4200, events: ["evt_1"] },
    },
  ]);
});

check("a replayed event is acknowledged once", async () => {
  const { status, body } = await call("/webhooks/payments", signed(rawEvent));
  deepStrictEqual([status, body.duplicate], [200, true]);
});

check("a body re-serialized by the server would not verify", async () => {
  const compact = JSON.stringify(JSON.parse(rawEvent));
  const { status } = await call("/webhooks/payments", signed(rawEvent, { signedRaw: compact }));
  deepStrictEqual(status, 401);
});

check("a tampered body is a 401", async () => {
  const tampered = rawEvent.replace('"inv_1001"', '"inv_1002"').replace("4200", "990");
  const { status } = await call("/webhooks/payments", signed(tampered, { signedRaw: rawEvent }));
  deepStrictEqual(status, 401);
});

check("a correctly signed but invalid event is a 400", async () => {
  const invalid = `{"id":"evt_2","type":"payment.refunded","created":1,"data":{}}`;
  const { status, body } = await call("/webhooks/payments", signed(invalid));
  deepStrictEqual([status, body.statusText], [400, "Validation failed"]);
});

check("a missing signature header is a 400", async () => {
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: rawEvent };
  deepStrictEqual((await call("/webhooks/payments", init)).status, 400);
});

check("the invoice reflects the verified event", async () => {
  const { body } = await call("/invoices/inv_1001");
  deepStrictEqual([body.status, body.events], ["paid", ["evt_1"]]);
});

check("the OpenAPI document documents uploads and webhooks", async () => {
  const { status, body } = await call("/_openapi.json");
  deepStrictEqual([status, openAPIErrors(body)], [200, []]);
  const upload = body.paths["/attachments"].post.requestBody.content["multipart/form-data"].schema;
  deepStrictEqual(upload.properties.file.format, "binary");
  const webhook = body.paths["/webhooks/payments"].post;
  deepStrictEqual(webhook.parameters[0].name, "x-signature");
  deepStrictEqual(Object.keys(webhook.requestBody.content), ["application/json"]);
  deepStrictEqual(
    body.webhooks["invoice.updated"].post.requestBody.content["application/json"].schema.properties
      .invoice,
    { $ref: "#/components/schemas/Invoice" },
  );
  deepStrictEqual(Object.keys(body.components.schemas).includes("Invoice"), true);
});

let failed = 0;
for (const [name, run] of checks) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}`);
  }
}
receiver.close();
process.exit(failed > 0 ? 1 : 0);
