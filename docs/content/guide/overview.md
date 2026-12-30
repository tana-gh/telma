---
description: What each page of the guide explains.
---

# Overview

This guide explains each part of Telma in turn. If you are new to Telma, begin with [Why Telma](./why.md) and the [Quick Start](../quick-start.md), which builds a small app.

Short examples leave out `import`s and definitions that don't matter to the point being made.

## The parts of an app

- [State and messages](./state.md): what owns the values, and what changes them
- [Scenarios](./scenarios.md): flows, their steps, and what a step can wait for
- [Locks and refused commands](./locks.md): protecting state while a step waits
- [Combining scenarios](./combining.md): calling one from another, and running many in parallel

## Views

- [Views](./views.md): showing the state, branching and repeating
- [Inputs](./inputs.md): text fields, checkboxes and selects
- [Components](./components.md): views that take props and children
- [Focus, dialogs and elements](./elements.md): when the element itself matters

## Around the app

- [Routing](./routing.md): several pages, each with its own view and scenarios
- [Pages, URLs and titles](./pages.md): links, the back button and `<head>`
- [Saving, restoring and time travel](./saving.md): continuing from the middle of a flow
- [Migrating saved data](./migration.md): loading what an older version saved
- [Rendering on the server](./ssr.md): sending pages as HTML

## While developing

- [Testing](./testing.md): testing flows without a page
- [Devtools](./devtools.md): the history, and going back in time
- [Flow diagrams and effects](./flow.md): seeing the flows as diagrams

## Good to know

- [Performance and limitations](./performance.md): measurements, and what isn't supported yet
- [Glossary](./glossary.md): what each word means in Telma

For each function and type, see the [API reference](../api/app.md).
