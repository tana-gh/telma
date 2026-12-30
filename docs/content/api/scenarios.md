---
description: Defining a scenario, its entry and its exits.
---

# Scenarios

A scenario is defined with its steps. What goes inside a step is in [Steps](./steps.md). Everything on this page is imported from `telma`.

## Defining

::: api telma
- `scenario`: [Scenarios](../guide/scenarios.md)
- `ScenarioTools`: [Wrapping several steps](../guide/scenarios.md#wrapping-several-steps)
:::

## Entries and exits

::: api telma
- `Start`: [Calling another scenario](../guide/combining.md#calling-another-scenario)
- `End`: [Calling another scenario](../guide/combining.md#calling-another-scenario)
- `end`
- `Position`: [Converting old data](../guide/migration.md#converting-old-data)
:::

## Types

::: types telma
- `Scenario`: What `scenario` returns
- `RootScenario`: A scenario that can start without being given a value, as `scenarios` of `createApp` requires
- `Steps`: The steps passed to `scenario`
- `SharedWait`: What the first argument of `during` can return
:::
