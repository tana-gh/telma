---
description: Protect state while a step waits, and decide what happens when a command is refused.
---

# Locks and refused commands

While one scenario waits, for a payment to finish for example, another may try to change the same state. A lock prevents that, and the types make sure that the other scenario says what to do then.

## Locking a store

During a step that contains `lock(Cart)`, commands from anyone else to `Cart` and its descendants are refused. Use it to protect state that mustn't change while you wait. Only the scenario holding the lock, its callers and the scenarios it calls aren't refused. Events and reads aren't affected by locks.

## Saying what to do when refused

A scenario can't know whether another scenario is holding a lock. So whenever it sends a command, it must say what happens if the command is refused.

```ts
// If refused, do something else. Leaving out locked is a type error
when(CouponEntered).do(($, coupon) =>
  $.trySend(ApplyCoupon, coupon).to("applied").locked(($) => $.to("rejected"))),

// If it can't be applied, skip it. Stays in the same step either way
when(NameTyped).do(($, name) => $.sendOrSkip(SetName, name)),

// Wait until it is allowed
run(fetchPrices, ids, {
  ok: ($, prices) => $.send(SetPrices, prices).to("idle"),
  /* ... */
}),
```

- **With `trySend` and `send`, commands are never applied only in part.** If any of the commands in the chain is refused, everything the handler changed is undone before going on to `locked` or waiting.
- **If you don't mind it being refused, use `sendOrSkip` to stay, or write the same move in `locked` to move on.** That way, the code records that it is fine for the command not to be applied.
- **If the scenario itself holds the lock, use `send`.** It is sent without waiting.
- `trySend` and `send` can't be mixed in one chain.
- Splitting it into statements, as in `$.trySend(..); return $.to(..);`, isn't a type error, and if the command is refused, only the move goes ahead. This appears under "Things to check" in [`telma flow`](./flow.md).

## Waiting after an event

`send` isn't available in a `when` that waits for an event, in the exits of `call`, or in `onRestore`, because reloading the page while waiting would lose the event that was received. Instead, move to a step for waiting and send it with `onEnter`.

```ts
idle: () => [
  when(OrderPlaced).do(($, { points }) => $.to("adding", { points })),
],
adding: ({ points }) => [
  onEnter(($) => $.send(AddPoints, points).to("idle")),
],
```

The scenario's position then records that it is waiting, so it goes on waiting after a restore. If something else makes it leave the step in the meantime, the command isn't sent.

## Showing that something was refused

To show on the page that something was refused, make a step for it. If the message should disappear once the lock is released, wait for `unlocked`.

```ts
unused: () => [
  when(CouponPressed).do(($) =>
    $.trySend(ApplyDiscount, 100).to("used").locked(($) => $.to("refused"))),
],
refused: () => [when(unlocked(Cart)).do(($) => $.to("unused"))], // Show the message only during this step
```

You don't need `unlocked` just to wait and then send a command. With `onEnter` and `send`, the command itself determines what to wait for.

Views can't send commands. To show that a button can't be pressed, write `disabled={ask(checkout).step !== "idle"}` or `disabled={ask(isLocked(Cart))}`.

## Sending from outside scenarios

Outside views and scenarios, in [tests](./testing.md) for example, you can send commands with `app.trySend(AddItem, item)`. These may be refused too; write what to do then in `.locked(() => ...)`. If you don't and the command is refused, a warning appears in the console during development. In every case, the refusal is recorded in the history.
