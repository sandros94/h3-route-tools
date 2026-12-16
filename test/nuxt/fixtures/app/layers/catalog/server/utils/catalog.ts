import { HTTPError } from "nitro/h3";

import { mug, tee } from "../../shared/products.ts";

export interface Product {
  sku: string;
  name: string;
  price: number;
  stock: number;
}

export const products: Product[] = [
  { ...mug, price: 12, stock: 40 },
  { ...tee, price: 25, stock: 12 },
];

export function requireProduct(sku: string): Product {
  const product = products.find((candidate) => candidate.sku === sku);
  if (!product) throw HTTPError.status(404, "Not Found", { message: "Product not found" });
  return product;
}
