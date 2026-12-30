// Scenarios: what to wait for, and which step to go to when it happens.
import { call, end, lock, own, run, scenario, unlocked, when, type End, type Secret, type Start } from "telmajs";
import { Cart, Session, App, LoginForm, total } from "./state.ts";
import {
  AddItem,
  ClearCart,
  ApplyDiscount,
  SetPrices,
  ChangeCode,
  RejectCode,
  AddPressed,
  CheckoutPressed,
  RefreshPressed,
  CouponPressed,
  CodeTyped,
  LoginSubmitted,
  LoginCancelled,
} from "./messages.ts";
import { fetchPrices, pay, verify } from "./api.ts";
import { SessionExpired, type Payment } from "./types.ts";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Scenario: logging in
type Login = {
  asking: Start<{ user: string }>;
  verifying: { user: string; code: Secret<string> };
  done: End;
  cancelled: End;
};

export const login = scenario<Login>("login", App, "asking", {
  asking: ({ user }) => [
    when(CodeTyped).do(($, code) => $.sendOrSkip(ChangeCode, code)),
    when(LoginSubmitted).do(($) => $.to("verifying", { user, code: $.ask(LoginForm).code })),
    when(LoginCancelled).do(($) => $.to("cancelled")),
  ],

  verifying: ({ user, code }) => [
    run(
      verify,
      { user, code },
      {
        ok: ($) => $.to("done"),
        fail: ($) => $.send(RejectCode).to("asking", { user }),
        onRestore: ($) => $.to("asking", { user }),
      },
    ),
    when(LoginCancelled).do(($) => $.to("cancelled")),
  ],

  done: end,
  cancelled: end,
});

// Scenario: checkout
type Checkout = {
  /** error is why the last payment failed. */
  idle: { error?: string };
  paying: Payment;
  reauth: { payment: Payment; user: string };
  done: End<{ receipt: string }>;
};

export const checkout = scenario<Checkout>("checkout", App, "idle", ({ during }) => ({
  idle: () => [
    when(AddPressed).do(($) => {
      const n = $.ask(Cart).items.length + 1;
      return $.sendOrSkip(AddItem, { id: `Item ${n}`, price: n * 100 });
    }),
    when(CheckoutPressed).do(($) => $.to("paying", { amount: $.ask(total), key: $.newId() })),
  ],

  ...during(() => [lock(Cart)], {
    paying: (payment) => [
      run(pay, payment, {
        ok: ($, { receipt }) => $.send(ClearCart).to("done", { receipt }),
        fail: ($, error) =>
          error instanceof SessionExpired
            ? $.to("reauth", { payment, user: $.ask(Session).user })
            : $.to("idle", { error: messageOf(error) }),
        onRestore: "rerun",
      }),
    ],

    reauth: ({ payment, user }) => [
      own(LoginForm),
      call(
        login,
        { user },
        {
          done: ($) => $.to("paying", payment),
          cancelled: ($) => $.to("idle"),
        },
      ),
    ],
  }),

  done: end,
}));

// Scenario: updating prices
type Refresh = { idle: { failed?: boolean }; fetching: { ids: string[] } };

export const refresh = scenario<Refresh>("refresh", App, "idle", {
  idle: () => [when(RefreshPressed).do(($) => $.to("fetching", { ids: $.ask(Cart).items.map((i) => i.id) }))],

  fetching: ({ ids }) => [
    run(fetchPrices, ids, {
      ok: ($, prices) => $.send(SetPrices, prices).to("idle"),
      fail: ($) => $.to("idle", { failed: true }),
      onRestore: "rerun",
    }),
  ],
});

// Scenario: a coupon that can be used once
type Coupon = { unused: {}; refused: {}; used: {} };

export const coupon = scenario<Coupon>("coupon", App, "unused", {
  unused: () => [
    when(CouponPressed).do(($) =>
      $.trySend(ApplyDiscount, 100)
        .to("used")
        .locked(($) => $.to("refused")),
    ),
  ],
  // Show that it was refused until the lock is released
  refused: () => [when(unlocked(Cart)).do(($) => $.to("unused"))],
  used: () => [],
});
