import { z } from "zod";

export const mug = { sku: "mug", name: "Mug" };
export const tee = { sku: "tee", name: "T-shirt" };

export const Stocked = z.object({ sku: z.enum([mug.sku, tee.sku]) });
