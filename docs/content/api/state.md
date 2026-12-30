---
description: Defining stores, queries, commands and events, connecting inputs, and secret values.
---

# State and messages

These define what an app consists of. Everything on this page is imported from `telmajs`.

## Stores

::: api telmajs
- `store`: [State and messages](../guide/state.md)
- `storeEach`: [Keeping a store for each item](../guide/combining.md#keeping-a-store-for-each-item)
- `at`: [Keeping a store for each item](../guide/combining.md#keeping-a-store-for-each-item)
:::

## Reading

Pass any of these to `ask`, as well as a store or a scenario.

::: api telmajs
- `query`: [Computing values with queries](../guide/state.md#computing-values-with-queries)
- `maybe`: [Rules](../guide/views.md#rules)
- `isLocked`: [Locking a store](../guide/locks.md#locking-a-store)
- `isEditable`: [Connecting inputs](../guide/inputs.md#connecting-inputs)
:::

## Messages

::: api telmajs
- `command`: [Changing state with commands](../guide/state.md#changing-state-with-commands)
- `event`: [Events that carry a value](../guide/state.md#events-that-carry-a-value)
:::

## Inputs

::: api telmajs
- `bind`: [Connecting inputs](../guide/inputs.md#connecting-inputs)
:::

## Secret values

::: api telmajs
- `secret`: [Secret values](../guide/saving.md#secret-values)
- `reveal`: [Secret values](../guide/saving.md#secret-values)
- `isLost`: [Secret values](../guide/saving.md#secret-values)
- `SecretLostError`
- `Secret`
:::

## Types

You rarely write these yourself, since TypeScript works them out.

::: types telmajs
- `Store`: What `store` returns, and `at` for a `storeEach`
- `StoreEach`: What `storeEach` returns
- `Query`: What `query` returns
- `Maybe`: What `maybe` returns
- `IsLocked`: What `isLocked` returns
- `IsEditable`: What `isEditable` returns
- `Source`: Anything that `ask` can read: a store, a scenario, or any of the above
- `Ask`: The type of `ask`
- `Command`: What `command` returns, and `at` for a command of a `storeEach`
- `CommandEach`: What `command` returns for a `storeEach`
- `EventMessage`: What `event` returns
- `Message`: A command or an event
- `Binding`: What `bind` returns
:::
