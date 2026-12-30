---
description: The problem Telma solves, how it solves it, how it compares with other approaches, and when not to use it.
---

# Why Telma

Telma is for apps with flows that take several steps: a payment that may ask you to log in again, a form that warns about unsaved changes, an upload that can be paused. It lets you write each flow in one place.

## Flows get scattered

Suppose that a payment can fail because the login has expired. The user should log in again, and then return to the same payment. With event handlers, it tends to look like this.

```ts
async function onBuyClick() {
  setIsPaying(true);
  try {
    const { receipt } = await pay({ amount: total(cart), key });
    clearCart();
    setReceipt(receipt);
  } catch (error) {
    if (error instanceof SessionExpired) setIsLoginOpen(true);
  } finally {
    setIsPaying(false);
  }
}

// In another component
function onLoginSuccess() {
  setIsLoginOpen(false);
  if (cameFromPayment) onBuyClick();
}
```

Each function is easy to read, but the flow isn't in any of them. To see what happens after the login, you have to find who sets `cameFromPayment`. And there are questions that the code doesn't answer.

- Can the cart change while the login is open? Then the amount is no longer the one that was shown.
- What if the user reloads the page during the payment?
- Can `isPaying` and `isLoginOpen` both be `true`? Nothing says that they can't.

## A flow in one place

In Telma, the same flow is one scenario.

```ts
scenario<Checkout>("checkout", App, "idle", ({ during }) => ({
  idle: () => [
    when(BuyPressed).do(($) =>
      $.to("paying", { amount: $.ask(total), key: $.newId() })),
  ],

  // Nothing else can change the cart until the flow is over
  ...during(() => [lock(Cart)], {
    paying: (payment) => [
      run(pay, payment, {
        ok: ($, { receipt }) => $.send(ClearCart).to("done", { receipt }),
        fail: ($, error) =>
          error instanceof SessionExpired ? $.to("reauth", { payment }) : $.to("idle"),
        onRestore: "rerun", // After a reload, continue by paying with the same key
      }),
    ],

    reauth: ({ payment }) => [
      call(login, {}, {
        done: ($) => $.to("paying", payment), // Back to the same payment
        cancelled: ($) => $.to("idle"),
      }),
    ],
  }),

  done: end,
}));
```

It reads from top to bottom, and each question has an answer in the code. The scenario is always in exactly one step, so combinations that make no sense can't occur. If you forget an exit of `login`, or what to do when the payment fails, it is a type error.

This works because of one rule: **only scenarios may react to a change of state by moving on to the next step.** Views show the state and tell what the user did, and nothing more.

## What follows from it

- **You can continue from the middle.** The step and its data are plain data, so [saving and restoring](./saving.md) them is enough to resume a flow after a reload.
- **You can go back in time.** The [devtools](./devtools.md) show every move, and return the app to any of them.
- **You can test flows without a page.** Emit events and check which step the scenario is in. See [Testing](./testing.md).
- **You can see the flows.** Telma [draws a diagram](./flow.md) of each scenario from the code.
- **Views stay simple.** They are compiled into static HTML and the parts that change, without a virtual DOM.

## Compared with other approaches

These are about how each approach treats flows, not about which one is better.

- **State in components, with handlers and effects**: Easy to start with, and enough for most pages. A flow that spans components is spread over their handlers, as above.
- **One store with messages**, as in [Elm](https://guide.elm-lang.org/architecture/) and [Redux](https://redux.js.org/understanding/thinking-in-redux/three-principles): The state is in one place, and every change has a name. The commands and events of Telma come from this idea. The functions that handle messages say how each one changes the state, though, and not how a flow continues from one to the next.
- **Flows as running functions**, as in [redux-saga](https://redux-saga.js.org/) and the [listener middleware](https://redux.js.org/usage/side-effects-approaches) of Redux Toolkit: A flow is written in one place, from top to bottom, as a generator or an async function. The position in the flow is inside the running function, which JavaScript has no way to save, so after a reload you have to work out yourself where to continue.
- **State machines**, as in [XState](https://stately.ai/docs/xstate): The closest to Telma. The position is data that can be [saved and restored](https://stately.ai/docs/persistence), the possible moves are written down, and they can be shown as diagrams. XState is well established, and works with React, Vue, Svelte and others. The main difference is in how flows share state. In XState each actor keeps its own, and they talk by sending events. In Telma scenarios work on the same stores, protect them with locks, and come with views made for them.

## When not to use it

- **Your pages have few flows.** If the app mostly shows data and sends forms, the steps and messages are more writing for little gain.
- **You need something proven.** Telma is experimental. Its API still changes, and there are no component libraries for it.
- **You need what isn't supported yet.** See [Performance and limitations](./performance.md#limitations).

To see how it feels, build a small app in the [Quick Start](../quick-start.md#your-first-app).
