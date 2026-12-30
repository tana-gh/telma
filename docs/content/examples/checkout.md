---
description: A cart and a payment that can be canceled, can fail, and carries on after a reload.
---

# A payment

A cart and a payment. The payment is a single scenario with three steps.

```demo [checkout 440]
```

Things to try:

- **Buy, then cancel.** Leaving the step aborts the request.
- **Fail the next payment.** The scenario goes back to `idle`, taking the reason with it.
- **Reload this page while paying.** The scenario carries on from the same step, with the same key, so a real server wouldn't charge twice.

In a new tab, the example comes with the [devtools](../guide/devtools.md), where you can go back to earlier screens. They are for development, and aren't part of ordinary production builds.

## The flow

::: flow checkout/checkout
Paying for a cart
:::

## The scenario

The step the example is in now is marked.

::: source checkout/scenario.ts
:::

## The view

The view shows the step, and tells what was pressed. It never decides where to go next.

::: source checkout/view.tsx
:::

## The state and messages

Commands change the state, and only scenarios send them. Events say what happened.

::: source checkout/state.ts
:::

::: source checkout/messages.ts
:::

## The services

What the scenarios ask of the world outside. Tests can use [something else](../guide/scenarios.md#services) in their place. Here they only wait a little, in place of a server.

::: source checkout/api.ts
:::

The part that starts the app is on [GitHub](https://github.com/tana-gh/telma/tree/main/examples/checkout). To build a similar app from the beginning, see [Your first app](../quick-start.md#your-first-app).
