import { createApp, maybe, type Snapshot } from "telmajs";
import { mount } from "telmajs/dom";
import * as server from "./server.ts";
import { App } from "./state.ts";
import { board, editing } from "./scenario.ts";
import { BoardView } from "./view.tsx";

const byId = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const STORAGE_KEY = "telma-board";

const start = (snapshot?: Snapshot) => createApp({ root: App, scenarios: [board], ...(snapshot && { snapshot }) });

function restore() {
  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (!saved) return start();
  try {
    return start(JSON.parse(saved));
  } catch (error) {
    console.warn("Could not restore the saved state, so starting from the beginning", error);
    return start();
  }
}

const app = restore();
const save = () => sessionStorage.setItem(STORAGE_KEY, JSON.stringify(app.snapshot()));
app.onCommit(save);
save();

mount(app, <BoardView />, byId("screen"));

// ---- What other people do ----

/** The open card. If none is open, the first card is used. */
const opened = () => {
  const position = app.ask(maybe(editing));
  return !position || position.step === "closed" ? null : position.data.seen.id;
};
// Wait a little before acting, so that it can also be tried with the details dialog open.
const later = (id: string, action: () => void) => byId(id).addEventListener("click", () => setTimeout(action, 3000));
later("move", () => server.move(opened()));
later("rewrite", () => server.rewrite(opened()));
later("remove", () => server.remove(opened()));
byId("disconnect").addEventListener("click", server.disconnect);
byId("reset").addEventListener("click", () => {
  sessionStorage.removeItem(STORAGE_KEY);
  server.reset();
  location.reload();
});
