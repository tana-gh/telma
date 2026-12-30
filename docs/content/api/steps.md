---
description: The functions that make up a step of a scenario, and what the handlers in it receive.
---

# Steps

A step of a scenario returns a list of the following. Everything on this page is imported from `telmajs`.

## Waiting

::: api telmajs
- `when`: [Events and conditions](../guide/scenarios.md#events-and-conditions)
- `elapsed`: [Waiting for time to pass](../guide/scenarios.md#waiting-for-time-to-pass)
- `reached`: [Waiting for time to pass](../guide/scenarios.md#waiting-for-time-to-pass)
- `unlocked`: [Showing that something was refused](../guide/locks.md#showing-that-something-was-refused)
- `onEnter`: [Waiting after an event](../guide/locks.md#waiting-after-an-event)
:::

## Tasks and connections

::: api telmajs
- `run`: [Running a task](../guide/scenarios.md#running-a-task)
- `listen`: [Receiving a series of values](../guide/scenarios.md#receiving-a-series-of-values)
- `Out`
:::

## Services

::: api telmajs
- `service`: [Services](../guide/scenarios.md#services)
- `replace`: [Services](../guide/scenarios.md#services)
- `Task`
- `Connection`
:::

## Other scenarios

::: api telmajs
- `call`: [Calling another scenario](../guide/combining.md#calling-another-scenario)
- `callEach`: [Running any number of things in parallel](../guide/combining.md#running-any-number-of-things-in-parallel)
:::

## Stores

::: api telmajs
- `lock`: [Locking a store](../guide/locks.md#locking-a-store)
- `editable`: [Connecting inputs](../guide/inputs.md#connecting-inputs)
- `own`: [Keeping a store for each item](../guide/combining.md#keeping-a-store-for-each-item)
:::

## Handlers

The functions you pass to `when`, `run` and so on receive `$` as their first argument. What it can do depends on where the handler is written.

| Where | Type of `$` |
|---|---|
| `when` waiting for an event | `EventContext` |
| `when` waiting for a condition, `onEnter`, `ok` and `fail` of `run`, `fail` of `listen` | `SendContext` |
| `next` of `listen` | `ListenContext` |
| The exits of `call`, and `onRestore` | `TryContext` |

You need these names only when you move part of a handler into a function of its own.

::: api telmajs
- `Context`: [What a step can contain](../guide/scenarios.md#what-a-step-can-contain)
- `EventContext`
- `SendContext`: [Saying what to do when refused](../guide/locks.md#saying-what-to-do-when-refused)
- `ListenContext`
- `TryContext`
:::

## Sending commands

What `trySend` and `send` of `$` return. Continue with their methods, as in `$.trySend(ApplyCoupon, coupon).to("applied").locked(...)`.

::: api telmajs
- `TrySent`: [Saying what to do when refused](../guide/locks.md#saying-what-to-do-when-refused)
- `EventTrySent`
- `Refusable`
- `Sent`
- `ListenSent`
:::

## Types

What the functions on this page return. You rarely write these yourself.

::: types telmajs
- `Wait`: Anything a step can contain
- `OnEvent`: What `when` returns for an event. Continue with `do`
- `OnCondition`: What `when` returns for a condition. Continue with `do`
- `When`: What `do` returns for an event
- `WhenTrue`: What `do` returns for a condition
- `Unlocked`: What `unlocked` returns
- `Time`: What `elapsed` and `reached` return
- `Condition`: Anything that can be waited for other than an event
- `Enter`: What `onEnter` returns
- `Run`: What `run` returns
- `Listen`: What `listen` returns
- `Service`: What `service` returns
- `Replacement`: What `replace` returns
- `Call`: What `call` returns
- `CallEach`: What `callEach` returns
- `Lock`: What `lock` returns
- `Editable`: What `editable` returns
- `Own`: What `own` returns
- `Moved`: What a handler returns when it moves to another step
- `Stayed`: What a handler returns when it stays in the same step
:::
