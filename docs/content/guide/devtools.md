---
description: See the history of your app, return to any point in it, and view its flow diagrams.
---

# Devtools

Pages opened through the dev server have a "Devtools" button at the bottom right. Pressing it opens a panel below the app, with the history on the left and the flow diagram on the right.

To try them without installing anything, open [an example](../examples/board.md) in a new tab. The examples are production builds with the devtools added for this site. The production build of your own app doesn't include them.

- **History**: Lists what happened, which step it led to and which stores changed, newest first. Press an entry and the app shows the page as it was then. You can also choose "Return to present" or "Resume from here".
- **Flow diagram**: Analyzes the code the page has loaded and draws a diagram for each scenario. If you change the code while it is open, the diagram is updated too.

## Good to know

- While the devtools are showing the past, you can't operate the app.
- "Dock right" puts the panel beside the app, and dragging the border changes its size. It remembers the side and the size for next time.
- "Open in a new tab" lets you do the same things from another tab. Use this while the app has a `<dialog modal>` open, because then the devtools inside the page can't be operated.
- Elements with a fixed position, and dialogs from the past, may be hidden under the devtools. Use another tab in that case too.
- Reloading the page starts the history afresh.
- In an app that sets `historyLimit`, the history is limited to that many entries.
- Drawing the diagrams requires [Mermaid](https://mermaid.js.org/). Install it with `npm install -D mermaid@13`, then reopen the devtools. Without it, you still get the history, the current step, the list of conditions and the things to check.
- The current step is marked in the diagram with a thick border and a color. It moves as you use the app; while viewing the past, the step at that time is shown with a gray dashed line.
- The devtools page is sent only the names of messages, scenarios, steps, stores and so on, the keys of `callEach` and `storeEach`, and any `id` given to `bind`. The values of state and messages are never sent.
- To remove the button, write `telma({ devtools: false })` in your Vite config.
- Production builds don't include the devtools.

## Changes while you edit

On the dev server, saving a file applies your changes while keeping the state. No configuration is needed.

- **Changes to views**: The page stays as it is, and only the views in that file are redrawn. In the redrawn parts, the focus and any input not held in the state are lost.
- **Changes to stores, scenarios and so on**: The page reloads and takes over the state from just before. The history starts afresh. A `run` in progress follows its `onRestore`, and secret values are lost. If the state can't be carried over, the app starts from the beginning.

Changes to views are applied in place only for files that export nothing but views, including `export default view(...)`. If the same file also defines stores or events, or does something like calling `mount`, the page reloads.

If you change a store's initial values, the values carried over still take precedence. Reload the page by hand to start from the beginning. To turn this off, write `telma({ hmr: false })`.
