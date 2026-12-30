---
description: A scenario is a flow written as steps. What a step can contain, and how to wait for events, conditions, time and tasks.
---

# Scenarios

A scenario is a flow written as steps. Each step says what it waits for and where to go next, and the types make sure that no step or exit is forgotten.

```ts
type Checkout = {
  idle: {};
  paying: { amount: number; key: string }; // The data this step holds
  done: End<{ receipt: string }>;
};

export const checkout = scenario<Checkout>("checkout", App, "idle", {
  idle: () => [
    when(BuyPressed).do(($) =>
      $.to("paying", { amount: $.ask(total), key: $.newId() })),
  ],

  paying: (payment) => [
    lock(Cart),
    run(pay, payment, {
      ok: ($, { receipt }) => $.send(ClearCart).to("done", { receipt }),
      fail: ($) => $.to("idle"),
      onRestore: "rerun",
    }),
    when(CancelPressed).do(($) => $.to("idle")),
  ],

  done: end,
});
```

```mermaid [The checkout scenario]
flowchart TD
  s0(["idle"])
  s1["paying<br/>lock cart<br/>run pay"]
  s2((("done")))
  s0 -->|"BuyPressed"| s1
  s1 -->|"pay succeeded / ClearCart"| s2
  s1 -->|"pay failed<br/>CancelPressed"| s0
```

A scenario is in one step at a time. Whatever calls `$.to()` first decides the next step, and everything else that was being waited for, or was in progress, is canceled. The changes to the state and the move made in one handler are committed together, so nothing is ever left half done.

## What a step can contain

The list a step returns can contain the following.

| Item | Meaning |
|---|---|
| `when(event).do(handle)` | Runs when the event happens. Moves with `$.to()` or stays with `$.stay()` |
| `when(source, test).do(handle)` | Runs when a store, a query or a scenario's position satisfies the condition. Must move to the next step |
| `onEnter(handle)` | Runs as soon as the step is entered. Must move to the next step |
| `when(unlocked(store)).do(handle)` | Runs when other scenarios' locks are released. Must move to the next step |
| `run(task, args, { ok, fail, onRestore })` | [Runs an async task](#running-a-task). Leaving the step aborts it through an `AbortSignal` |
| `lock(store)` | During this step, refuses commands from anyone else |
| `editable(store)` | During this step, accepts input from fields connected with `bind` |
| `own(store, state?, { key }?)` | Places a store that exists only during this step |
| `call(scenario, input?, exits)` | Runs another scenario and decides the next step for each of its exits |
| `callEach(scenario, items, { key, input })` | Runs another scenario in parallel for each item of a list |
| `listen(source, args, { next, fail })` | Receives a series of values, from a WebSocket for example. Leaving the step disconnects it |
| `goTo(page, { ok, fail })` | Moves to another page once its view is loaded. For apps with [the router](./routing.md#moving-from-a-scenario) |
| `preload(page)` | Starts loading the view of a page that comes next. For apps with [the router](./routing.md#loading-a-view-early) |
| `when(elapsed(ms)).do(handle)` | Runs when that much time has passed since entering the step. Must move to the next step |
| `when(reached(time)).do(handle)` | Runs when the clock reaches that time. Must move to the next step |

Some of these have pages of their own: [`lock`](./locks.md), [`editable`](./inputs.md#connecting-inputs), [`call`](./combining.md#calling-another-scenario), [`callEach`](./combining.md#running-any-number-of-things-in-parallel) and [stores for each item](./combining.md#keeping-a-store-for-each-item).

The `$` passed to handlers offers the following.

| Operation | Meaning |
|---|---|
| `$.trySend(command, payload?)` | Applies a command. Continue it with `to` or `stay`, and then `locked` |
| `$.sendOrSkip(command, payload?)` | Applies a command and stays in the same step. If it is refused, only that command is skipped. Available in the same places as `$.stay()` |
| `$.send(command, payload?)` | Applies a command once no lock refuses it. Available in `ok` and `fail` of `run`, in `listen`, in `onEnter`, and in a `when` that waits for a condition |
| `$.emit(event, payload?)` | Emits an event |
| `$.ask(source)` | Reads a store, a query or a scenario's position |
| `$.to(step, data?)` | Moves to the next step. Naming the current step leaves it and enters it again (so `run` and the like start over) |
| `$.stay()` | Stays in the same step. Anything in progress, such as `run`, continues. Available in a `when` that waits for an event and in `next` of `listen` |
| `$.newId()`, `$.now()` | Give an ID or the time. Keep them in the step's data and they stay the same after a restore |

A step function can't read state. Pass the values it needs when moving there, as in `$.to("paying", { amount: $.ask(total) })`. The only exception is the arguments `listen` uses when it starts connecting.

## Running a task

`run` starts an async function when the step is entered, and moves on when it finishes. All three of `ok`, `fail` and `onRestore` are required.

```ts
paying: (payment) => [
  run(pay, payment, {
    ok: ($, { receipt }) => $.send(ClearCart).to("done", { receipt }), // It succeeded
    fail: ($, error) => $.to("idle"), // It threw an error
    onRestore: "rerun", // The app was restored while it was running
  }),
],
```

A task can't be saved in the middle. If the app is saved during `paying` and restored later, nobody knows whether the server had already received the payment. `onRestore` says what to do then.

| `onRestore` | What happens | When to choose it |
|---|---|---|
| `"rerun"` | Runs the task again with the same arguments | Running it twice does no harm: it only reads, or the server can tell that it is the same request, by a `key` for example |
| `($) => $.to("idle")` | Moves to another step instead | Running it twice could do harm, or the user should decide. Also whenever the arguments contain a [secret](./saving.md#secret-values), which is lost on restore |

- **The task receives the arguments and an `AbortSignal`.** Pass the signal on to `fetch`, so that leaving the step really stops the request.
- **Pass everything the task needs as arguments.** Only the data of the step is there to run it again from.
- **To use something else in tests and on a server**, wrap the function in a [service](#services).
- **An app is restored** when it is created from a [snapshot](./saving.md) or resumed from an earlier point in its history. That includes [taking over a page from the server](./ssr.md) and [some changes during development](./devtools.md#changes-while-you-edit).

## Services

`run` and [`listen`](#receiving-a-series-of-values) are the only places where a scenario reaches the world outside, such as a server. Wrap what they call in `service`, and tests and servers can use something else in its place.

```ts
// api.ts
import { service } from "telmajs";

export const pay = service("pay", async (payment: Payment, signal: AbortSignal): Promise<{ receipt: string }> => {
  const response = await fetch("/pay", { method: "POST", body: JSON.stringify(payment), signal });
  if (!response.ok) throw new Error("Payment failed");
  return response.json();
});
```

Pass it on as it is, as in `run(pay, payment, { ... })`. Normally there is nothing else to do. To use another function, tell the app.

```ts
import { createApp, replace } from "telmajs";

const app = createApp({
  root: App,
  scenarios: [checkout],
  services: [replace(pay, async () => ({ receipt: "r-1" }))],
});
```

- **It applies to that app only.** Other apps, such as those for other requests on a server, go on using the real one.
- **A service isn't a function.** Calling it yourself, or giving `replace` a function with other arguments or another result, is a type error.
- **The name is shown in the history and in errors.**
- **You don't have to use it.** Plain functions work too, but can't be replaced.
- **Services don't use other services.** Let them share a plain function instead.
- **On a server, services that aren't replaced don't run.** See [Requests on the server](./ssr.md#requests-on-the-server).

For IDs and the time, use `$.newId()` and `$.now()`, which can be replaced with `newId` and `now` of `createApp`.

## Events and conditions

`when` can wait for either an event or a condition.

```ts
shopping: ({ goal }) => [
  when(CancelPressed).do(($) => $.to("idle")),                               // An event
  when(total, (t) => t >= goal).do(($, t) => $.to("reached", { total: t })), // A condition on a value
],
refused: () => [when(unlocked(Cart)).do(($) => $.to("unused"))],             // A condition on a lock
```

| Aspect | Event | Condition |
|---|---|---|
| When it runs | The moment it happens | Whenever it holds, including on entering the step and after a restore |
| `$.stay()` | Available | Not available (the condition would keep holding, so it would never end) |
| `$.send()` | Not available (the event could be lost while waiting) | Available |

- **A condition isn't "the moment it changed".** If it already holds on entering the step, it runs right away.
- **Conditions are checked after each commit.** Holding only partway through a commit doesn't trigger them.
- **You don't need to stop waiting yourself.** It ends when the step is left.
- **If you know which event is the cause, we recommend waiting for the event.** With only a condition, it is hard to tell from the flow why the scenario moved on.

## Waiting for time to pass

Time is a condition too.

```ts
waiting: () => [when(elapsed(3000)).do(($) => $.to("listening"))],

// Log out after 10 minutes. The data holds $.now() + 600_000
signedIn: ({ until }) => [when(reached(until)).do(($) => $.to("signedOut"))],
```

- **`elapsed` counts from when the step was entered.** It starts over after a restore and after moving with `$.to()`.
- **`reached` keeps its time.** If that time has already passed when restoring, it runs right away.

## Receiving a series of values

`listen` stays connected only during the step, and runs `next` each time a value arrives.

```ts
const changes = ({ since }: { since: number }, { next, fail }: Out<Change>) => {
  const socket = new WebSocket(`/changes?since=${since}`);
  socket.onmessage = (e) => next(JSON.parse(e.data));
  socket.onclose = () => fail();
  return () => socket.close();
};

listening: () => [
  listen(changes, (ask) => ({ since: ask(Saved).until }), {
    next: ($, change) => $.send(Merge, change).stay(),
    fail: ($) => $.to("waiting"),
  }),
],
```

- **The arguments are read once, when connecting.** It also reconnects after a restore, so if you keep track in the state of how far you got, you can continue from there.
- **Values are processed in the order they arrive.** If a lock refuses `send`, that value and those after it wait until the lock is released. Waiting values aren't saved.
- **Losing the connection is a `fail`.** So is an exception thrown by the connecting function or by the function that makes its arguments. The step you move to decides whether to reconnect.

## Wrapping several steps

With `during`, you can write once what is in effect throughout several steps. It can wrap `when`, `lock`, `editable`, `own` and `preload`.

```ts
scenario<Checkout>("checkout", App, "idle", ({ during }) => ({
  idle: () => [/* ... */],
  ...during(() => [lock(Cart)], {
    paying: (payment) => [/* ... */],
    reauth: (data) => [/* ... */],
  }),
  done: end,
}));
```

A store placed with `own` is kept while moving within the group. To recreate it when the thing being edited changes, add a `key`.

```ts
during(({ original }) => [own(Draft, { title: original.title }, { key: original.id })], {
  editing: ({ original }) => [/* ... */],
  confirming: ({ original }) => [/* ... */],
});
```

## Errors

- **An error in a task given to `run`** goes to `fail`, whatever kind it is. Look at the `error` argument to tell them apart.
- **An error thrown by a handler** undoes everything that handler changed, and the scenario stays in the same step. If the handler was waiting for an event, the error is thrown from the `emit` that sent it.
- **Errors that can't be thrown to a caller**, such as those in a handler that runs when a task finishes, or while a view is being updated, go to `onError` of `createApp`. Without it they are thrown on their own, so they appear in the console and reach `window.onerror`.

```ts
const app = createApp({ root: App, scenarios: [checkout], onError: (error) => report(error) });
```
