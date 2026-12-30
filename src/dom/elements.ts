// What happens when an element appears in the document.
import type { RefTools } from "../jsx-runtime.ts";
import { adopting, serving, update, whenConnected } from "./drawing.ts";
import type { Scope } from "./types.ts";

/** Calls use when the element appears, and cleans up just before it is removed. */
export function reference<E extends Element>(
  scope: Scope,
  element: E,
  use: (element: E, tools: RefTools) => void | (() => void),
): void {
  let present = true;
  scope.onDispose(() => (present = false));
  const run = () => {
    const cleanup = use(element, {
      watch(compute, apply) {
        // The element may have been removed while waiting for something to load.
        if (present) scope.watch(compute, apply);
      },
    });
    if (cleanup) scope.onDispose(cleanup);
  };
  whenConnected.push({ app: scope.app, element, run });
}

/** Focuses the element when it appears. */
export function focus(scope: Scope, element: HTMLElement): void {
  if (serving) return;
  // When taking over a page, don't move the focus away from what the user is already using.
  const { activeElement } = document;
  if (adopting && activeElement && activeElement !== document.body) return;
  whenConnected.push({ app: scope.app, element, run: () => element.focus() });
}

/**
 * Opens as a dialog that blocks everything else while it is present.
 * It is closed before being removed, so the browser returns the focus to where it was.
 */
export function modal(scope: Scope, dialog: HTMLDialogElement): void {
  // A dialog can be opened as modal only in the browser. Until then, its contents aren't shown.
  if (serving) return;
  const { app } = scope;
  let openedAsModal: boolean | null = null;
  const open = () => {
    // While viewing the past, open it so that it doesn't get in the way of using the history.
    const asModal = app.viewing === null;
    if (dialog.open && openedAsModal === asModal) return;
    openedAsModal = asModal;
    if (dialog.open) dialog.close();
    if (asModal) dialog.showModal();
    else dialog.show();
  };
  const reopen = () => {
    if (dialog.isConnected) update(open);
  };
  // The state decides whether it closes, so stop the browser from closing it with the Esc key and so on.
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  dialog.addEventListener("close", reopen);
  const stop = app.onCommit(reopen);
  scope.onDispose(() => {
    stop();
    dialog.removeEventListener("close", reopen);
    update(() => dialog.close());
  });
  whenConnected.push({ app, element: dialog, run: open });
}
