import { createApp, type Snapshot } from "telmajs";
import { mount } from "telmajs/dom";
import { syncHead } from "telmajs/head";
import { RouterView, syncRoutes } from "telmajs/router";
import { App } from "./state.ts";
import { head, router } from "./router.tsx";

const byId = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const STORAGE_KEY = "telma-articles";

const start = (snapshot?: Snapshot) => createApp({ root: App, router, ...(snapshot && { snapshot }) });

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

syncRoutes(app);
syncHead(app, head);
mount(app, <RouterView />, byId("screen"));
byId("reset").addEventListener("click", () => {
  sessionStorage.removeItem(STORAGE_KEY);
  location.assign(import.meta.env.BASE_URL);
});
