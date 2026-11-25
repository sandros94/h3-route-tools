import { H3 } from "h3";
import { defineEndpoints } from "h3-route-tools";
import type { InferRoutes } from "h3-route-tools";
import { defineOpenAPIHandler } from "h3-route-tools/openapi";

import { openapi } from "./openapi.ts";
import { categoryList, setPrice } from "./src/categories.ts";
import { lowStock, stockLevel } from "./src/inventory.ts";
import { getProduct, listProducts } from "./src/products.ts";
import { createQuote } from "./src/quotes.ts";
import { productPriceHistory, productReviews } from "./src/reviews.ts";

export const endpoints = defineEndpoints({
  "/products": listProducts,
  "/products/:sku": getProduct,
  "/products/:sku/price": setPrice,
  "/products/:sku/reviews": productReviews,
  "/products/:sku/price-history": productPriceHistory,
  "/categories": categoryList,
  "/inventory": lowStock,
  "/inventory/:sku": stockLevel,
  "/quotes": createQuote,
});

export type Routes = InferRoutes<typeof endpoints>;

export const app = new H3().register(endpoints);

app.get("/_openapi.json", defineOpenAPIHandler(openapi));
