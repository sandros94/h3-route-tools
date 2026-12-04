import { HTTPError } from "nitro/h3";

export interface Product {
  sku: string;
  name: string;
  price: number;
  stock: number;
}

export const products: Product[] = [
  { sku: "mug", name: "Mug", price: 12, stock: 40 },
  { sku: "tee", name: "T-shirt", price: 25, stock: 12 },
];

export function requireProduct(sku: string): Product {
  const product = products.find((candidate) => candidate.sku === sku);
  if (!product) throw HTTPError.status(404, "Not Found", { message: "Product not found" });

  return product;
}
