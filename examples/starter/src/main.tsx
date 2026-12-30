import { createApp, type Snapshot } from "telmajs";
import { mount } from "telmajs/dom";
import { removing } from "./removing.ts";
import { saving } from "./saving.ts";
import { App } from "./state.ts";
import { AppView } from "./view.tsx";

// Save the state and the scenarios' positions, and pick up from there the next time the app is opened.
const STORAGE_KEY = "my-app";

const start = (snapshot?: Snapshot) =>
  createApp({ root: App, scenarios: [saving, removing], ...(snapshot && { snapshot }) });

function restore() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return start();
  try {
    return start(JSON.parse(saved));
  } catch (error) {
    console.warn("Could not restore the saved state, so starting from the beginning", error);
    return start();
  }
}

const app = restore();
app.onCommit(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(app.snapshot())));
mount(app, <AppView />, document.getElementById("app")!);
