# my-app

A starting point for apps built with [Telma](https://github.com/tana-gh/telma). It contains a small app for writing and saving memos. `docs/content/guide/` in the Telma repository explains how to write one.

## Getting started

Telma isn't published to npm, so build a package file and install that. Run the following in the Telma directory.

```sh
pnpm install
pnpm pack                                # Creates telma-0.1.0.tgz
cp -r examples/starter ../my-app
cd ../my-app
npm install ../telma/telma-0.1.0.tgz     # Also installs the other dependencies
npm run dev
```

Saving a memo that contains "fail" fails, so you can also see what happens then. "Devtools" at the bottom right shows the history and flow diagrams of the scenarios. The diagrams also need `npm install -D mermaid@13`.

## What to change

| File | Contents |
|---|---|
| `src/state.ts` | The state |
| `src/messages.ts` | Commands that change the state, and events that say what happened |
| `src/saving.ts` | The flow for saving (a scenario) |
| `src/removing.ts` | Deleting memos (a scenario) |
| `src/saving.test.ts` | Tests for both scenarios. They need no page |
| `src/view.tsx` | The page |
| `src/style.css` | How the page looks |
| `src/api.ts` | Talking to the server. A stand-in for now |
| `src/main.tsx` | Startup, and saving and restoring the state |

To add an action such as a button, create an event, send it from the view with `emit`, and add a `when` to the scenario that waits for it. To add an input, create a field in `src/state.ts` and connect it with `value={bind(Draft, "field")}`. Input is accepted only in steps that contain `editable(Draft)`.

When you make it your own, also change `name` in `package.json`, `title` in `index.html`, and `STORAGE_KEY` in `src/main.tsx`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the dev server |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the types |
| `npm run build` | Checks the types and makes a production build in `dist/` |
| `npm run preview` | Serves the production build so you can try it |
| `npm run flow` | Writes the flow diagrams and the list of effects to `flow.md` |
| `npm run shapes` | Checks whether the shape of the saved state has changed since the version you last published |

When you first publish, record the shapes with `npm run shapes -- --update` and commit the resulting `src/telma.lock.json` to Git. If you later change a shape and forget to write a conversion, `npm run shapes` reports an error.
