import { createApp, type Snapshot } from "telmajs";
import { mount } from "telmajs/dom";
import { App } from "./state.ts";
import { checkout } from "./scenario.ts";
import { ShopView } from "./view.tsx";

const STORAGE_KEY = "telma-checkout";

const start = (snapshot?: Snapshot) => createApp({ root: App, scenarios: [checkout], ...(snapshot && { snapshot }) });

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
mount(app, <ShopView />, document.querySelector("#shop")!);

app.onCommit(() => sessionStorage.setItem(STORAGE_KEY, JSON.stringify(app.snapshot())));
document.querySelector("#reset")!.addEventListener("click", () => {
  sessionStorage.removeItem(STORAGE_KEY);
  location.reload();
});
