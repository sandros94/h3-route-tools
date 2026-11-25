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
