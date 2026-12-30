/** Puts a devtools button in the corner of the page, and reports the history and scenario positions to the devtools page. */
import type { App } from "../../app.ts";
import { formatHistory } from "../../format.ts";
import { nameAt } from "../../runtime/paths.ts";
import { CHANNEL, type Action, type AppState, type Internals, type ToPage, type ToPanel } from "./protocol.ts";

/** A number for each tab, so that apps in other tabs aren't mixed in. */
const PAGE = "telma-devtools-page";
const page = sessionStorage.getItem(PAGE) ?? Math.random().toString(36).slice(2);
sessionStorage.setItem(PAGE, page);

// ---- Reporting to the devtools ----

interface Attached {
  readonly id: string;
  readonly app: App;
  readonly internals: Internals;
  /** The number of the last history entry sent. */
  sent: number;
}

const load = Math.random().toString(36).slice(2);
let count = 0;
const attached = new Map<App, Attached>();
const channel = new BroadcastChannel(CHANNEL);
const post = (apps: AppState[] | null) => channel.postMessage({ type: "state", page, apps } satisfies ToPanel);

function stateOf(target: Attached, all: boolean): AppState {
  const { id, app, internals } = target;
  const { name, history } = internals;
  // New entries are at the end, so count from there.
  let from = history.length;
  while (from > 0 && (all || history[from - 1]!.seq > target.sent)) from--;
  target.sent = history.at(-1)?.seq ?? -1;
  return {
    id,
    name,
    viewing: app.viewing,
    positions: Object.entries(internals.shown().scenarios).map(([path, { step }]) => ({
      scenario: nameAt(path),
      step,
    })),
    first: history[0]?.seq ?? 0,
    all,
    entries: history.slice(from).map((entry) => ({ seq: entry.seq, text: formatHistory([entry]) })),
  };
}

function announce(all: boolean): void {
  post([...attached.values()].map((target) => stateOf(target, all)));
}

globalThis.__TELMA_DEVTOOLS__ = (app, internals) => {
  attached.set(app, { id: `${load}-${count++}`, app, internals, sent: -1 });
  app.onCommit(() => {
    settle();
    announce(false);
  });
  announce(true);
  return () => {
    attached.delete(app);
    settle();
    announce(false);
  };
};
channel.addEventListener("message", ({ data }: MessageEvent<ToPage | ToPanel>) => {
  if (data.type === "hello") announce(true);
  if (data.type !== "act" || data.page !== page) return;
  const target = [...attached.values()].find(({ id }) => id === data.app);
  if (target) act(target, data.action);
});
window.addEventListener("pagehide", () => post(null));
// When the back button shows the page again just as it was when closed.
window.addEventListener("pageshow", () => announce(true));

// ---- Viewing the past ----

/** Apps whose past is shown from the devtools. Doesn't include apps that used travel themselves. */
const held = new Set<App>();
/** body.inert from before the page was made inoperable. null while it is operable. */
let inertBefore: boolean | null = null;

function act({ app, internals }: Attached, action: Action): void {
  switch (action.type) {
    case "travel":
      // The panel may still show old entries that have since been dropped.
      if (!internals.history.some(({ seq }) => seq === action.seq)) return;
      // Disable the page first, so that it doesn't take the focus when the past appears.
      held.add(app);
      settle(true);
      internals.travel(action.seq);
      return;
    case "live":
      app.returnToLive();
      return;
    case "resume":
      if (app.viewing !== null) app.resumeHere();
  }
}

/** Only while showing the past, makes the page inoperable and shows a bar. */
function settle(starting = false): void {
  for (const app of held) {
    if (!attached.has(app) || (!starting && app.viewing === null)) held.delete(app);
  }
  if (held.size > 0 && inertBefore === null) {
    inertBefore = document.body.inert;
    document.body.inert = true;
  } else if (held.size === 0 && inertBefore !== null) {
    document.body.inert = inertBefore;
    inertBefore = null;
  }
  bar.hidden = held.size === 0;
  const past = [...held].flatMap(({ viewing }) => (viewing === null ? [] : `#${viewing}`));
  label.textContent = `Viewing the past: ${past.join(", ")}`;
}

// ---- The button and the frame ----

const URL = `${import.meta.env.BASE_URL}__telma/#${page}`;
/** Remembers that it was open, so that it is still open after a code change reloads the page. */
const OPEN = "telma-devtools-open";
/** Where it is placed and how large it is. Kept for the next time it is opened. */
const SIDE = "telma-devtools-side";
const SIZE = "telma-devtools-size";
const DEFAULT_SIZE = 45;

const host = document.createElement("telma-devtools");
// Isolated so that it neither affects the app's CSS nor is affected by it.
const root = host.attachShadow({ mode: "open" });
root.innerHTML = `
  <style>
    :host { all: initial; color-scheme: light dark; font: 13px/1.5 system-ui, sans-serif; color: CanvasText; }
    [hidden] { display: none !important; }
    button, a { font: inherit; color: CanvasText; }
    button { padding: 4px 10px; border: 1px solid GrayText; border-radius: 6px; background: Canvas; cursor: pointer; }
    #open, #bar, #dock { position: fixed; z-index: 2147483647; }
    #open { right: 12px; bottom: 12px; opacity: .75; box-shadow: 0 1px 4px #0004; }
    #open:hover, #open:focus-visible { opacity: 1; }
    #bar { left: 12px; bottom: 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; max-width: calc(100vw - 48px); padding: 6px 12px; border: 2px solid #455a64; border-radius: 8px; background: #cfd8dc; color: #000; box-shadow: 0 1px 6px #0006; }
    #dock { box-sizing: border-box; right: 0; bottom: 0; display: flex; flex-direction: column; background: Canvas; }
    #dock[data-side="bottom"] { left: 0; height: var(--size); border-top: 1px solid GrayText; }
    #dock[data-side="right"] { top: 0; width: var(--size); border-left: 1px solid GrayText; }
    #dock[data-side="bottom"] ~ #bar { bottom: calc(var(--size) + 12px); }
    #grip { position: absolute; touch-action: none; }
    [data-side="bottom"] > #grip { inset: -4px 0 auto; height: 8px; cursor: ns-resize; }
    [data-side="right"] > #grip { inset: 0 auto 0 -4px; width: 8px; cursor: ew-resize; }
    #grip:hover, #grip:focus-visible { background: Highlight; outline: none; }
    header { display: flex; justify-content: flex-end; align-items: center; gap: 12px; padding: 4px 12px; border-bottom: 1px solid color-mix(in srgb, GrayText 50%, Canvas); }
    iframe { flex: 1; min-height: 0; border: 0; }
  </style>
  <button id="open" type="button">Devtools</button>
  <div id="dock" role="region" aria-label="Devtools" hidden>
    <div id="grip" role="separator" tabindex="0" aria-label="Devtools size" aria-valuemin="15" aria-valuemax="85"></div>
    <header>
      <a href="${URL}" target="_blank" rel="noopener">Open in a new tab</a>
      <button id="side" type="button"></button>
      <button id="close" type="button">Close</button>
    </header>
  </div>
  <div id="bar" hidden>
    <strong id="label" role="status"></strong>
    <button id="live" type="button">Return to present</button>
    <button id="resume" type="button">Resume from here</button>
  </div>
`;
const find = <E extends HTMLElement>(id: string) => root.getElementById(id) as E;
const opener = find("open");
const dock = find("dock");
const grip = find("grip");
const bar = find("bar");
const label = find("label");
/** Leaves space on the page so that the app isn't hidden under the devtools. */
const space = document.createElement("style");

let side: "bottom" | "right" = localStorage.getItem(SIDE) === "right" ? "right" : "bottom";
let size = Number(localStorage.getItem(SIZE)) || DEFAULT_SIZE;

function arrange(): void {
  const length = `${size}${side === "bottom" ? "vh" : "vw"}`;
  dock.dataset.side = dock.hidden ? "" : side;
  host.style.setProperty("--size", length);
  space.textContent = dock.hidden ? "" : `html { padding-${side}: ${length} !important; }`;
  find("side").textContent = side === "bottom" ? "Dock right" : "Dock bottom";
  grip.ariaOrientation = side === "bottom" ? "horizontal" : "vertical";
  grip.ariaValueNow = String(Math.round(size));
}

function resize(next: number): void {
  size = Math.min(85, Math.max(15, next));
  localStorage.setItem(SIZE, String(size));
  arrange();
}

function open(): void {
  // Recreate it each time it is opened, so that the latest code is analyzed.
  const frame = document.createElement("iframe");
  frame.title = "Devtools";
  frame.src = URL;
  dock.append(frame);
  dock.hidden = false;
  opener.hidden = true;
  arrange();
  sessionStorage.setItem(OPEN, "1");
}

function close(): void {
  dock.querySelector("iframe")?.remove();
  dock.hidden = true;
  opener.hidden = false;
  arrange();
  sessionStorage.removeItem(OPEN);
  opener.focus();
}

opener.addEventListener("click", open);
find("close").addEventListener("click", close);
find("side").addEventListener("click", () => {
  side = side === "bottom" ? "right" : "bottom";
  localStorage.setItem(SIDE, side);
  arrange();
});
grip.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  grip.setPointerCapture(event.pointerId);
});
grip.addEventListener("pointermove", ({ pointerId, clientX, clientY }) => {
  if (!grip.hasPointerCapture(pointerId)) return;
  resize(100 * (1 - (side === "bottom" ? clientY / innerHeight : clientX / innerWidth)));
});
grip.addEventListener("keydown", (event) => {
  const step = { ArrowUp: 5, ArrowLeft: 5, ArrowDown: -5, ArrowRight: -5 }[event.key];
  if (step === undefined) return;
  event.preventDefault();
  resize(size + step);
});
for (const type of ["live", "resume"] as const) {
  find(type).addEventListener("click", () => {
    for (const app of [...held]) act(attached.get(app)!, { type });
  });
}

document.documentElement.append(host, space);
arrange();
if (sessionStorage.getItem(OPEN)) open();
