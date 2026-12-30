// Values the user can change too, such as those of inputs, kept matched to the state.
import type { Binding } from "../define/bind.ts";
import { isEditable } from "../define/query.ts";
import type { Ask } from "../define/source.ts";
import { valueAt } from "../path.ts";
import { SecretBox } from "../secret.ts";
import { ownEvents, setReadonly } from "./attributes.ts";
import { adopting, chosenRadios, replays, serving, updating } from "./drawing.ts";
import type { Scope } from "./types.ts";

const isBinding = (value: unknown): value is Binding<string | boolean> =>
  typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "bind";

/** Reads and writes a value connected with bind. If it isn't connected, returns the value as is. */
function connect(scope: Scope, element: Element, compute: (ask: Ask) => unknown) {
  let bound: Binding<string | boolean> | null = null;
  return {
    get bound() {
      return bound;
    },
    read: (ask: Ask): unknown => {
      const value = compute(ask);
      bound = isBinding(value) ? value : null;
      return bound ? valueAt(ask(bound.store), bound.path) : value;
    },
    /** Writes to the state before the event handlers written in the view run. */
    writeOn(type: string, current: () => string | boolean): void {
      element.addEventListener(
        type,
        (event) => {
          if (bound && updating === 0 && !ownEvents.has(event)) scope.app.input(bound, current());
        },
        true,
      );
    },
  };
}

/** Functions that match elements to the state. Elements other than the one operated may change too. */
const syncs = new WeakMap<Element, () => void>();

let watchingReset = false;

function keepInSync(element: Element, sync: () => void): void {
  if (serving) return;
  syncs.set(element, sync);
  if (watchingReset) return;
  watchingReset = true;
  document.addEventListener(
    "reset",
    ({ target }) => {
      // The browser restores values after all event handlers have finished.
      setTimeout(() => {
        for (const field of (target as HTMLFormElement).elements) syncs.get(field)?.();
      });
    },
    true,
  );
}

/** Choosing a radio button deselects the others in its group without an event. */
function syncRadios(radio: HTMLInputElement): void {
  const { name, form } = radio;
  if (name === "") return;
  const all = (radio.getRootNode() as ParentNode).querySelectorAll<HTMLInputElement>("input[type=radio]");
  for (const other of all) if (other.name === name && other.form === form) syncs.get(other)?.();
}

/**
 * A value the user can change too. After the handlers finish, it is matched to the value in the state.
 * Even if a command is refused, the page and the state never disagree.
 * Call this after on, so that the handlers run first.
 */
export function control(
  scope: Scope,
  element: Element,
  name: "value" | "checked" | "open",
  compute: (ask: Ask) => unknown,
  syncOn: "input" | "change" | "toggle",
): void {
  const target = element as Element & { value: string; checked: boolean; open: boolean };
  let current: string | boolean;
  const sync = () => {
    // Assigning moves the cursor even if the value is the same, so write only when it differs.
    if (target[name] !== current) (target as any)[name] = current;
  };
  const connection = connect(scope, element, compute);
  const isRadio = (element as HTMLInputElement).type === "radio";
  const before = !adopting ? undefined : isRadio && name === "checked" ? chosenRadios.has(element) : target[name];
  scope.watch(connection.read, (value) => {
    // Only inputs can show a secret value on the page. If it has been lost, show an empty string.
    // Never put it in HTML that is sent.
    const plain = value instanceof SecretBox ? (value.lost || serving ? "" : value.open()) : value;
    current = name === "value" ? String(plain ?? "") : Boolean(plain);
    sync();
  });
  const { bound } = connection;
  if (bound && name === "checked" && isRadio) {
    throw new Error("bind cannot be used for checked on a radio button. Read the value, and emit an event in onChange");
  }
  if (bound && name === "value") {
    syncOn = "input";
    scope.watch(
      // If the item to write to doesn't exist, don't accept input.
      (ask) => connection.read(ask) === undefined || !ask(isEditable((connection.bound ?? bound).store)),
      (refused) => setReadonly(element, { refused }),
    );
  }
  element.addEventListener(syncOn, (event) => {
    // Rewriting the value during IME composition, as for Japanese, breaks the composition.
    if ((event as InputEvent).isComposing) return;
    sync();
    if (name === "checked" && isRadio) {
      syncRadios(element as HTMLInputElement);
    }
  });
  keepInSync(element, sync);
  if (syncOn === "toggle") {
    // toggle also arrives later when opened or closed to match the state.
    const mark = (event: Event) => {
      if (target.open === current) ownEvents.add(event);
    };
    element.addEventListener("toggle", mark, true);
  }
  connection.writeOn(syncOn, () => target[name]);
  if (syncOn === "input") {
    let isComposing = false;
    element.addEventListener("compositionstart", () => (isComposing = true));
    element.addEventListener("compositionend", () => {
      isComposing = false;
      // Firefox sends the input event of the committed text only after this, so matching right away would lose the text.
      setTimeout(() => {
        if (!isComposing) sync();
      });
    });
  }
  if (before !== undefined && before !== current! && wasOperated(element as HTMLInputElement, name, before)) {
    // Setting open sends toggle by itself.
    replayLater(element, () => ((target as any)[name] = before), name === "open" ? [] : undefined);
  }
}

/** Whether the user changed the value before startup. The browser may also adjust what the HTML says, such as line breaks. */
function wasOperated(field: HTMLInputElement, name: "value" | "checked" | "open", before: unknown): boolean {
  if (name === "value") {
    if (before === field.defaultValue) return false;
    const { content } = Object.assign(document.createElement("template"), { innerHTML: field.outerHTML });
    return before !== (content.firstElementChild as HTMLInputElement).value;
  }
  // Choosing a radio button only sends events to the one chosen, not to those it deselects.
  if (name === "checked") return before !== field.defaultChecked && (field.type !== "radio" || before === true);
  return true;
}

/**
 * Matches the selection of a <select> to the value in the state, and does so again when options are added or removed later.
 * If no option matches the value, nothing is selected.
 */
export function select(scope: Scope, element: HTMLSelectElement, compute: (ask: Ask) => unknown): void {
  let current: string | ReadonlySet<string> = "";
  const sync = () => {
    if (typeof current === "string") {
      if (element.value !== current) element.value = current;
      return;
    }
    for (const option of element.options) {
      const selected = current.has(option.value);
      if (option.selected !== selected) option.selected = selected;
    }
  };
  const connection = connect(scope, element, compute);
  const chosen = adopting ? operatedOptions(element) : null;
  connection.writeOn("change", () => element.value);
  scope.watch(connection.read, (value) => {
    current = Array.isArray(value) ? new Set(value.map(String)) : String(value ?? "");
    sync();
  });
  if (serving) return;
  element.addEventListener("change", sync);
  keepInSync(element, sync);
  if (chosen) {
    replayLater(element, () => {
      for (const option of element.options) option.selected = chosen.has(option);
    });
  }
  // When options are added or removed, the browser may select a different one.
  const observer = new MutationObserver(sync);
  observer.observe(element, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ["value"],
  });
  scope.onDispose(() => observer.disconnect());
}

/** The options the user chose before startup. null if the selection is as in the HTML. */
function operatedOptions(element: HTMLSelectElement): ReadonlySet<HTMLOptionElement> | null {
  const options = [...element.options];
  const written = options.filter((option) => option.defaultSelected);
  // If the HTML selects nothing, the browser chooses the first one.
  if (!element.multiple && written.length === 0) written.push(...options.slice(0, 1));
  const chosen = new Set(element.selectedOptions);
  return chosen.size === written.length && written.every((option) => chosen.has(option)) ? null : chosen;
}

/** Input from before startup is handled as if it were entered now. */
function replayLater(element: Element, apply: () => void, types: readonly string[] = ["input", "change"]): void {
  replays.push(() => {
    apply();
    for (const type of types) element.dispatchEvent(new Event(type, { bubbles: true }));
  });
}
