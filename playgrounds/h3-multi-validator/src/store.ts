export interface Money {
  amount: number;
  currency: string;
}

export interface Product {
  sku: string;
  name: string;
  categoryId: string;
  price: Money;
  tags: string[];
}

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
}

export interface Review {
  id: string;
  sku: string;
  rating: number;
  title: string;
  body: string;
  createdAt: string;
}

export interface Stock {
  sku: string;
  onHand: number;
  reserved: number;
}

export const CURRENCY = "EUR";

export const categories = new Map<string, Category>([
  ["audio", { id: "audio", name: "Audio", parentId: null }],
  ["headphones", { id: "headphones", name: "Headphones", parentId: "audio" }],
  ["cables", { id: "cables", name: "Cables", parentId: null }],
]);

export const products = new Map<string, Product>(
  [
    { sku: "HP-100", name: "Studio headphones", categoryId: "headphones", amount: 14900 },
    { sku: "HP-200", name: "Wireless headphones", categoryId: "headphones", amount: 22900 },
    { sku: "SPK-10", name: "Bookshelf speaker", categoryId: "audio", amount: 18900 },
    { sku: "CBL-3M", name: "XLR cable 3m", categoryId: "cables", amount: 1990 },
  ].map(({ amount, ...product }) => [
    product.sku,
    { ...product, price: { amount, currency: CURRENCY }, tags: [product.categoryId] },
  ]),
);

export const priceHistory = new Map<string, { at: string; amount: number }[]>([
  [
    "HP-100",
    [
      { at: "2026-01-01", amount: 159 },
      { at: "2026-06-01", amount: 149 },
    ],
  ],
]);

export const reviews: Review[] = [
  {
    id: "rev_1",
    sku: "HP-100",
    rating: 5,
    title: "Flat and honest",
    body: "Exactly what a mixing reference should sound like.",
    createdAt: "2026-03-02T10:00:00.000Z",
  },
];

export const stock = new Map<string, Stock>(
  [...products.keys()].map((sku) => [sku, { sku, onHand: 10, reserved: 2 }]),
);
