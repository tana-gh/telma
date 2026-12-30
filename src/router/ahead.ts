import { insideLinkAt } from "../url/link.ts";

/** How long to stay on a link before its page is loaded, in ms, so that links the pointer only passes over aren't. */
const PATIENCE = 100;

/**
 * Calls load with where a link leads, once it seems about to be followed: the pointer or the focus stays on it, or it
 * is pressed. `data-preload` on a link, or on something around it, says whether to; otherwise isOn does.
 */
export function loadAhead(isInside: (url: URL) => boolean, isOn: boolean, load: (url: URL) => void): () => void {
  let on: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function leave(): void {
    on = null;
    clearTimeout(timer);
  }

  function onEvent({ type, target }: Event): void {
    const found = insideLinkAt(target, isInside);
    // Moving between the elements inside one link isn't leaving it.
    if (found && found.link === on && type !== "pointerdown") return;
    leave();
    if (!found) return;
    const { link, to } = found;
    const choice = link.closest("[data-preload]")?.getAttribute("data-preload");
    if (choice === undefined ? !isOn : choice === "false") return;
    // People who ask browsers to save data. Not every browser tells.
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    if (type === "pointerdown") {
      load(to);
      return;
    }
    on = link;
    timer = setTimeout(load, PATIENCE, to);
  }

  const events = ["pointerover", "pointerdown", "focusin"];
  for (const type of events) document.addEventListener(type, onEvent, { passive: true });
  return () => {
    leave();
    for (const type of events) document.removeEventListener(type, onEvent);
  };
}
