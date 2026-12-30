// Messages: commands that change the state, and events that say what happened.
import { command, event, secret, type Secret } from "telmajs";
import { Cart, LoginForm } from "./state.ts";
import type { Item, Prices } from "./types.ts";

export const AddItem = command("AddItem", Cart, (s, item: Item) => {
  s.items.push(item);
});
export const ClearCart = command("ClearCart", Cart, (s) => {
  s.items = [];
  s.discount = 0;
});
export const ApplyDiscount = command("ApplyDiscount", Cart, (s, amount: number) => {
  s.discount = amount;
});
export const SetPrices = command("SetPrices", Cart, (s, prices: Prices) => {
  for (const item of s.items) item.price = prices[item.id] ?? item.price;
});
export const ChangeCode = command("ChangeCode", LoginForm, (s, code: Secret<string>) => {
  s.code = code;
  s.error = null;
});
export const RejectCode = command("RejectCode", LoginForm, (s) => {
  s.code = secret("");
  s.error = "The code is incorrect";
});
export const AddPressed = event("AddPressed");
export const CheckoutPressed = event("CheckoutPressed");
export const RefreshPressed = event("RefreshPressed");
export const CouponPressed = event("CouponPressed");
export const CodeTyped = event<Secret<string>>("CodeTyped");
export const LoginSubmitted = event("LoginSubmitted");
export const LoginCancelled = event("LoginCancelled");
