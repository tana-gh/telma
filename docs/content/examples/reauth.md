---
description: When the login expires during a payment, log in again and return to it.
---

# Logging in again

The login expires in the middle of a payment. The payment starts another scenario for logging in, and carries on when it ends. [Why Telma](../guide/why.md) explains why this is hard to write otherwise.

```demo [reauth 560]
```

Things to try:

- **Add an item and buy it.** You are asked for a code, which is 1234. The payment then goes on by itself.
- **Enter a wrong code, or cancel.** Each has its own way out.
- **Press “Update prices”, then buy before it finishes.** The payment locks the cart, so the new prices wait until it is over. Cancel, and they appear.
- **Reload this page while the code is asked for.** The payment is still waiting. The code itself is [secret](../api/state.md#secret), so it isn't saved.

In a new tab, the example comes with the [devtools](../guide/devtools.md), where you can go back to earlier screens. They are for development, and aren't part of ordinary production builds.

## The flow

The payment waits in `reauth` while the login runs.

::: flow reauth/checkout
A payment that may need a login
:::

::: flow reauth/login
Logging in with a code
:::

## The scenarios

The steps the example is in now are marked. There can be more than one, since several scenarios run at the same time.

::: source reauth/scenario.ts
:::

## The views

::: source reauth/view.tsx
:::

## The state and messages

Commands change the state, and only scenarios send them. Events say what happened.

::: source reauth/state.ts
:::

::: source reauth/messages.ts
:::

## The services

What the scenarios ask of the world outside. Tests can use [something else](../guide/scenarios.md#services) in their place. Here they only wait a little, in place of a server.

::: source reauth/api.ts
:::

The part that starts the app is on [GitHub](https://github.com/tana-gh/telma/tree/main/examples/reauth). See also [Combining scenarios](../guide/combining.md) and [Locks and refused commands](../guide/locks.md).
