---
description: A task board with dragging, saving in the background, and changes made by other people.
---

# Task board

Cards that you move and edit while other people do the same. Changes show at once and are saved in the background.

```demo [board 600]
```

Things to try:

- **Drag a card.** With the keyboard, press Enter on the handle to the left of the title, move the card with the arrow keys, and press Enter again.
- **Fail the next request, then move a card.** That card alone offers to try again or to undo.
- **Press “Someone rewrites it”, then open the first card and change its title within 3 seconds.** When their change arrives, you are asked which version to keep.
- **Disconnect.** The board connects again, and catches up on what it missed.

In a new tab, the example comes with the [devtools](../guide/devtools.md), where you can go back to earlier screens. They are for development, and aren't part of ordinary production builds.

## The flows

Five scenarios share the work: `board` loads the cards and runs the others, `feed` receives what others do, `moving` is for dragging, `editing` is for the dialog, and one `saving` runs for each card that has changes. These are two of them.

::: flow board/saving
Saving the changes to one card
:::

::: flow board/editing
Editing a card
:::

`[condition 1]` and so on stand for conditions too long to show. [`telma flow`](../guide/flow.md) lists what they are.

## The scenarios

The steps the example is in now are marked.

::: source board/scenario.ts
:::

## The views

::: source board/view.tsx
:::

## The state and messages

Commands change the state, and only scenarios send them. Events say what happened.

::: source board/state.ts
:::

::: source board/messages.ts
:::

## The services

What the scenarios ask of the world outside. Tests can use [something else](../guide/scenarios.md#services) in their place. `server.ts`, which stands in for a real server, is on [GitHub](https://github.com/tana-gh/telma/blob/main/examples/board/server.ts).

::: source board/api.ts
:::

The part that starts the app is on [GitHub](https://github.com/tana-gh/telma/tree/main/examples/board). See also [Running any number of things in parallel](../guide/combining.md#running-any-number-of-things-in-parallel).
