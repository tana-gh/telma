// State: the values the app holds.
import { query, secret, store } from "telmajs";
import type { Item } from "./types.ts";

export const Cart = store("cart", { state: { items: [] as Item[], discount: 0 } });
export const Session = store("session", { state: { user: "Alice" } });
export const App = store("app", { children: [Cart, Session] });
export const LoginForm = store("loginForm", {
  state: { code: secret(""), error: null as string | null },
});

export const total = query(Cart, ({ items, discount }) =>
  Math.max(0, items.reduce((sum, i) => sum + i.price, 0) - discount),
);
