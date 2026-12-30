// Scenarios: what to wait for, and which step to go to when it happens.
import { end, lock, run, scenario, when, type End } from "telmajs";
import { Cart, App, total } from "./state.ts";
import { AddItem, ClearCart, AddPressed, CheckoutPressed, CancelPressed } from "./messages.ts";
import { pay } from "./api.ts";
import type { Payment } from "./types.ts";

type Checkout = {
  /** error is why the last payment failed. */
  idle: { error?: string };
  paying: Payment;
  done: End<{ receipt: string }>;
};

export const checkout = scenario<Checkout>("checkout", App, "idle", {
  idle: () => [
    when(AddPressed).do(($) => {
      const n = $.ask(Cart).items.length + 1;
      return $.sendOrSkip(AddItem, { id: `Item ${n}`, price: n * 100 });
    }),
    when(CheckoutPressed).do(($) => $.to("paying", { amount: $.ask(total), key: $.newId() })),
  ],

  paying: (payment) => [
    lock(Cart), // Nothing else can change the cart during this step
    run(pay, payment, {
      ok: ($, { receipt }) => $.send(ClearCart).to("done", { receipt }),
      fail: ($, error) => $.to("idle", { error: error instanceof Error ? error.message : String(error) }),
      onRestore: "rerun", // After a reload, continue by paying with the same key
    }),
    when(CancelPressed).do(($) => $.to("idle")), // Also aborts the request
  ],

  done: end,
});
