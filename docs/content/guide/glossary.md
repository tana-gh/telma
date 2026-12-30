---
description: What the words used in this documentation mean in Telma.
---

# Glossary

What the words used in this documentation mean in Telma.

## State

### Store

Owns a part of the state. Stores form a tree with one at the top. See [State and messages](./state.md).

### Query

A value computed from stores and other queries. See [Computing values with queries](./state.md#computing-values-with-queries).

### Command

A message that changes the state of one store. Only scenarios send commands while the app runs normally. See [Changing state with commands](./state.md#changing-state-with-commands).

### Event

A message that says something happened. It changes nothing by itself; scenarios decide what to do. See [Events that carry a value](./state.md#events-that-carry-a-value).

### Commit

The moment when the changes and the move made by a handler take effect together. Conditions are checked, and views updated, after each commit.

## Scenarios

### Scenario

A flow written as steps. See [Scenarios](./scenarios.md).

### Step

Where a scenario can be. It holds data, and lists what to wait for.

### Position

The step a scenario is in now, together with that step's data. `ask(checkout)` returns it as `{ step, data }`.

### Handler

A function that runs when what a step waits for happens. It receives `$`, and says where to go next.

### Condition

Something that holds or not, such as a value having reached a goal. Unlike an event, it can already hold when the step is entered. See [Events and conditions](./scenarios.md#events-and-conditions).

### Task

An async function given to `run`. Leaving the step aborts it. See [Running a task](./scenarios.md#running-a-task).

### Service

Something outside the app that `run` or `listen` uses, such as a request. Tests and servers can use something else in its place. See [Services](./scenarios.md#services).

### Exit

A step marked with `End`, where a scenario called by another one finishes. The caller decides what to do for each exit. See [Calling another scenario](./combining.md#calling-another-scenario).

### Owner

The store a scenario is defined for. The scenario can act only on that store and its descendants, except that any scenario can move to another [page](#page).

### Lock

Refuses commands from other scenarios during a step. See [Locks and refused commands](./locks.md).

### Refused

What happens to a command sent to a locked store: it isn't applied, and the sender decides what to do then.

## Views

### View

A function that returns JSX. It shows the state and emits events. See [Views](./views.md).

### Page

One of the places in an app that has a URL. With `telmajs/router`, pages are the ends of the tree passed to `defineRoutes`. See [Routing](./routing.md).

### Binding

A connection between an input and a field of a store, made with `bind`. See [Connecting inputs](./inputs.md#connecting-inputs).

### Hydration

Taking over the HTML made on the server instead of creating elements anew. `hydrate` does this. See [Rendering on the server](./ssr.md).

## Time

### Snapshot

The state and the positions of all scenarios at one moment, as data that can be saved. See [Saving and restoring](./saving.md#saving-and-restoring).

### Restore

Starting an app from a snapshot. A `run` that was in progress follows its [`onRestore`](./scenarios.md#running-a-task).

### History

The record of every commit, with what caused it. Kept only in development unless you set `historyLimit`. See [History and time travel](./saving.md#history-and-time-travel).

### Time travel

Showing the app as it was at an earlier entry of the history. See [Devtools](./devtools.md).
