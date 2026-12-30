---
description: Defining views, branching and repeating, showing them on a page, and attributes that differ from HTML.
---

# Views

Views are written in JSX. Everything on this page is imported from `telmajs/dom`.

## Defining

::: api telmajs/dom
- `view`: [Views](../guide/views.md)
- `ViewContext`
- `Children`: [Wrapper components](../guide/components.md#wrapper-components)
- `AttributesOf`: [Passing attributes along](../guide/components.md#passing-attributes-along)
:::

## Branching and repeating

::: api telmajs/dom
- `Show`: [Switching what is shown](../guide/views.md#switching-what-is-shown)
- `Switch`: [Switching what is shown](../guide/views.md#switching-what-is-shown)
- `For`: [Repeating](../guide/views.md#repeating)
:::

## Showing on a page

::: api telmajs/dom
- `mount`: [Your first app](../quick-start.md#startup)
- `hydrate`: [Rendering on the server](../guide/ssr.md)
- `serverState`: [Rendering on the server](../guide/ssr.md)
:::

## Attributes

Attributes have the same names as in HTML and SVG. These differ, or don't exist there.

| Attribute | Meaning |
|---|---|
| `onClick`, `onInput` and so on | Event handlers. Only the first letter after `on` is a capital, as in `onKeydown` |
| `value`, `checked`, `open` | Follow the state even after the user changes them. They also accept [`bind`](./state.md#bind). See [Values the user can change](../guide/inputs.md#values-the-user-can-change) |
| `class` | Also accepts lists and conditions. See [Setting `class`](../guide/views.md#setting-class) |
| `autofocus` | Focuses the element each time it appears. See [Focus and dialogs](../guide/elements.md#focus-and-dialogs) |
| `modal` | On `<dialog>`, opens it while it is present. See [Focus and dialogs](../guide/elements.md#focus-and-dialogs) |
| `ref` | A function that is called with the element when it appears. See [Working with elements directly](../guide/elements.md#working-with-elements-directly) |

::: api telmajs/dom
- `Classes`: [Setting `class`](../guide/views.md#setting-class)
- `RefTools`: [Working with elements directly](../guide/elements.md#working-with-elements-directly)
:::

## Types

::: types telmajs/dom
- `Rendered`: The type of a JSX expression
- `Received`: Marks the props a component received, so that it can spread them onto an element
- `View`: What JSX is compiled into. You need it only to create elements without JSX
- `Scope`: What a `View` receives
:::
