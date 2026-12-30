import { mount } from "telmajs/dom";
import { createApp, type Snapshot } from "telmajs";
import { App } from "./state.ts";
import { checkout, coupon, refresh } from "./scenario.ts";
import { ShopView } from "./view.tsx";

const byId = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const STORAGE_KEY = "telma-reauth";

const start = (snapshot?: Snapshot) =>
  createApp({ root: App, scenarios: [checkout, refresh, coupon], ...(snapshot && { snapshot }) });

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
mount(app, <ShopView />, byId("shop"));

const save = () => sessionStorage.setItem(STORAGE_KEY, JSON.stringify(app.snapshot()));
app.onCommit(save);
save();
byId("reset").addEventListener("click", () => {
  sessionStorage.removeItem(STORAGE_KEY);
  location.reload();
});
