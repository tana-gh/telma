// State: the values the app holds.
import { query, store } from "telmajs";
import type { Item } from "./types.ts";

export const Cart = store("cart", { state: { items: [] as Item[] } });
export const App = store("app", { children: [Cart] });

export const total = query(Cart, (s) => s.items.reduce((sum, i) => sum + i.price, 0));
