import { H3, HTTPError, bodyLimit } from "h3";
import { defineEndpoint } from "h3-route-tools";
import { z } from "zod";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "text/plain"]);
const SIGNATURE_TOLERANCE_SECONDS = 300;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? "whsec_dev";

interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  description: string | undefined;
  tags: string[];
  file: File;
}

interface Invoice {
  id: string;
  status: "open" | "paid" | "failed";
  amount: number;
  events: string[];
}

const attachments = new Map<string, Attachment>();
const invoices = new Map<string, Invoice>([
  ["inv_1001", { id: "inv_1001", status: "open", amount: 4200, events: [] }],
  ["inv_1002", { id: "inv_1002", status: "open", amount: 990, events: [] }],
]);
const processedEvents = new Set<string>();

const AttachmentParams = z.object({ id: z.uuid() });

const Upload = z.object({
  file: z
    .instanceof(File)
    .refine((file) => file.size > 0, "The file is empty")
    .refine((file) => ALLOWED_TYPES.has(file.type), "The file type is not allowed"),
  description: z.string().max(200).optional(),
  tags: z.union([z.string().min(1), z.array(z.string().min(1)).max(10)]).optional(),
});

const PaymentEvent = z.discriminatedUnion("type", [
  z.object({
    id: z.string().startsWith("evt_"),
    type: z.literal("payment.succeeded"),
    created: z.number().int(),
    data: z.object({
      invoiceId: z.string(),
      amount: z.number().int().positive(),
      currency: z.string().length(3),
    }),
  }),
  z.object({
    id: z.string().startsWith("evt_"),
    type: z.literal("payment.failed"),
    created: z.number().int(),
    data: z.object({ invoiceId: z.string(), reason: z.string() }),
  }),
]);

const SignatureHeaders = z.object({
  "x-signature": z
    .string()
    .regex(/^t=\d+,v1=[0-9a-f]{64}$/)
    .transform((header) => {
      const [t, v1] = header.split(",").map((part) => part.slice(part.indexOf("=") + 1));
      return { timestamp: Number(t), digest: v1! };
    }),
});

function summary({ file: _file, ...attachment }: Attachment) {
  return { ...attachment, url: `/attachments/${attachment.id}/content` };
}

function requireAttachment(id: string): Attachment {
  const attachment = attachments.get(id);
  if (!attachment) throw HTTPError.status(404, "Not Found", { message: "Attachment not found" });
  return attachment;
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

const uploadAttachment = defineEndpoint({
  method: "POST",
  middleware: [bodyLimit(MAX_UPLOAD_BYTES)],
  validate: { body: { "multipart/form-data": Upload } },
  handler: async (event) => {
    const form = await event.req.formData();
    const file = form.get("file") as File;
    const description = form.get("description");
    const attachment: Attachment = {
      id: crypto.randomUUID(),
      name: file.name,
      type: file.type,
      size: file.size,
      description: typeof description === "string" ? description : undefined,
      tags: form.getAll("tags").map(String),
      file,
    };
    attachments.set(attachment.id, attachment);
    event.res.status = 201;
    return summary(attachment);
  },
});

const listAttachments = defineEndpoint({
  method: "GET",
  validate: { query: z.object({ tag: z.string().optional() }) },
  handler: (event) => {
    const { tag } = event.context.validated.query;
    return [...attachments.values()]
      .filter((attachment) => tag === undefined || attachment.tags.includes(tag))
      .map(summary);
  },
});

const attachmentContent = defineEndpoint({
  method: "GET",
  validate: { params: AttachmentParams },
  handler: (event) => {
    const { file, name, type } = requireAttachment(event.context.validated.params.id);
    return new Response(file, {
      headers: { "content-type": type, "content-disposition": `attachment; filename="${name}"` },
    });
  },
});

const paymentWebhook = defineEndpoint({
  method: "POST",
  validate: { headers: SignatureHeaders, body: PaymentEvent },
  handler: async (event) => {
    const { timestamp, digest } = event.context.validated.headers["x-signature"];
    if (Math.abs(Date.now() / 1000 - timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
      throw HTTPError.status(401, "Unauthorized", { message: "Signature expired" });
    }
    const raw = await event.req.text();
    if (!timingSafeEqual(await hmac(WEBHOOK_SECRET, `${timestamp}.${raw}`), digest)) {
      throw HTTPError.status(401, "Unauthorized", { message: "Invalid signature" });
    }
    const payment = await event.req.json();
    if (processedEvents.has(payment.id)) return { received: true, duplicate: true };
    const invoice = invoices.get(payment.data.invoiceId);
    if (!invoice)
      throw HTTPError.status(422, "Unprocessable Content", { message: "Unknown invoice" });
    if (payment.type === "payment.succeeded" && payment.data.amount !== invoice.amount) {
      throw HTTPError.status(422, "Unprocessable Content", { message: "Amount mismatch" });
    }
    processedEvents.add(payment.id);
    invoice.status = payment.type === "payment.succeeded" ? "paid" : "failed";
    invoice.events.push(payment.id);
    return { received: true, invoice };
  },
});

const getInvoice = defineEndpoint({
  method: "GET",
  validate: { params: z.object({ id: z.string() }) },
  handler: (event) => {
    const invoice = invoices.get(event.context.validated.params.id);
    if (!invoice) throw HTTPError.status(404, "Not Found", { message: "Invoice not found" });
    return invoice;
  },
});

export const app = new H3()
  .post("/attachments", uploadAttachment)
  .get("/attachments", listAttachments)
  .get("/attachments/:id/content", attachmentContent)
  .post("/webhooks/payments", paymentWebhook)
  .get("/invoices/:id", getInvoice);
