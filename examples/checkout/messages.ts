// Messages: commands that change the state, and events that say what happened.
import { command, event } from "telmajs";
import { Cart } from "./state.ts";
import type { Item } from "./types.ts";

export const AddItem = command("AddItem", Cart, (s, item: Item) => {
  s.items.push(item);
});
export const ClearCart = command("ClearCart", Cart, (s) => {
  s.items = [];
});
export const AddPressed = event("AddPressed");
export const CheckoutPressed = event("CheckoutPressed");
export const CancelPressed = event("CancelPressed");
