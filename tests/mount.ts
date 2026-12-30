import type { App } from "telmajs";
import { mount as mountNormally, type Rendered } from "telmajs/dom";
import { adopt, serve } from "../src/dom/mount.ts";
import { htmlOf, serverDocument } from "../src/server-dom.ts";

/** In the "hydration" project, puts HTML made for the server in the page first and takes it over. */
export function mount(app: App, view: Rendered, target: Element): () => void {
  if (!import.meta.env.FROM_SERVER) return mountNormally(app, view, target);
  const before = target.lastChild;
  target.insertAdjacentHTML("beforeend", htmlOf(serve(app, view, serverDocument)));
  return adopt(app, view, before ? before.nextSibling : target.firstChild);
}
