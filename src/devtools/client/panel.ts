/** The devtools page, with the history on the left and the flow diagram on the right. Runs as a separate document from the app's page. */
import type { Report, ScenarioReport, Table } from "../render.ts";
import { CHANNEL, type Action, type AppState, type ToPage, type ToPanel } from "./protocol.ts";

declare global {
  /** Loaded beforehand, but only if the user installed it. */
  var mermaid:
    | {
        initialize(config: object): void;
        render(id: string, code: string): Promise<{ svg: string }>;
      }
    | undefined;
}

const SELECTED = "telma-devtools-scenario";

const style = document.createElement("style");
style.textContent = `
  :root { color-scheme: light dark; font: 14px/1.6 system-ui, sans-serif; }
  body { display: grid; grid-template: 100vh / minmax(14rem, 22rem) minmax(0, 1fr); margin: 0; }
  aside, .flow { overflow: auto; }
  aside { box-sizing: border-box; padding: 0 0 16px; border-right: 1px solid color-mix(in srgb, GrayText 50%, Canvas); }
  aside > p { margin: 8px 12px; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; position: sticky; top: 0; padding: 8px 12px; background: Canvas; }
  .controls h2 { margin: 0; }
  ol { list-style: none; margin: 0; padding: 0; }
  li > button { width: 100%; padding: 2px 12px; border: 0; border-top: 1px solid color-mix(in srgb, GrayText 30%, Canvas); border-radius: 0; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.6 ui-monospace, monospace; }
  li > button:hover { background: color-mix(in srgb, GrayText 15%, Canvas); }
  .flow { container-type: inline-size; }
  /* Without growing to the width of the diagram, nav would leave the screen when scrolling sideways. */
  .content { box-sizing: border-box; width: max-content; min-width: 100%; padding: 0 16px 16px; }
  .content :is(p, ul, .wide) { max-width: calc(100cqw - 32px); }
  @media (width < 640px) {
    body { grid-template: 40vh 60vh / minmax(0, 1fr); }
    aside { border-right: 0; border-bottom: 1px solid GrayText; }
  }
  nav { display: flex; flex-wrap: wrap; gap: 8px; position: sticky; top: 0; left: 16px; width: fit-content; max-width: calc(100cqw - 32px); padding: 8px 0; background: Canvas; }
  button { font: inherit; padding: 2px 12px; border: 1px solid GrayText; border-radius: 6px; background: Canvas; color: CanvasText; cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  button[aria-current="true"], li > button[aria-current="true"]:hover { background: CanvasText; color: Canvas; }
  h2 { font-size: 1rem; margin: 24px 0 4px; }
  .diagram { width: max-content; margin: 8px 0; }
  .wide { overflow: auto; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid color-mix(in srgb, GrayText 50%, Canvas); padding: 2px 8px; text-align: left; vertical-align: top; }
  code { font: 12px/1.6 ui-monospace, monospace; }
  .location { color: GrayText; margin: 0; }
  .status { margin: 0; font-weight: bold; }
  nav small { opacity: .8; }
  .node.current > :is(rect, circle, path, polygon) { fill: #ffd54f; stroke: #e65100; stroke-width: 4px; }
  .node.current.past > :is(rect, circle, path, polygon) { fill: #cfd8dc; stroke: #455a64; stroke-dasharray: 6 4; }
  .node.current text { fill: #000; }
  .error { color: light-dark(#b00020, #ff8a80); white-space: pre-wrap; }
`;
document.head.append(style);

type Content = Node | string;

function element(tag: string, content: readonly Content[] = [], className = ""): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...content);
  return node;
}

/** Turns \`...\` and \`\` ... \`\` into code elements. */
function rich(text: string): Content[] {
  return text
    .split(/(`` .*? ``|`[^`]*`)/)
    .filter((part) => part !== "")
    .map((part) => {
      const found = /^`` (.*) ``$|^`([^`]*)`$/.exec(part);
      return found ? element("code", [found[1] ?? found[2]!]) : part;
    });
}

const list = (items: readonly string[]) =>
  element(
    "ul",
    items.map((item) => element("li", rich(item))),
  );

function button(content: readonly Content[], onClick: () => void): HTMLButtonElement {
  const node = element("button", content) as HTMLButtonElement;
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function table({ caption, head, rows }: Table): HTMLElement {
  const row = (tag: string, cells: readonly string[]) =>
    element(
      "tr",
      cells.map((cell) => element(tag, rich(cell))),
    );
  const body = rows.map((cells) => row("td", cells));
  return element("section", [
    element("p", rich(caption)),
    element("div", [element("table", [row("th", head), ...body])], "wide"),
  ]);
}

// ---- Talking to the app's page ----

const channel = new BroadcastChannel(CHANNEL);
/** The tab that opened the devtools. If the URL was opened directly, the first tab heard from, until it closes. */
let page = location.hash.slice(1);
/** The state received from the app's page. null while not connected. */
let apps: readonly AppState[] | null = null;

channel.addEventListener("message", ({ data }: MessageEvent<ToPage | ToPanel>) => {
  if (data.type !== "state") return;
  page ||= data.page;
  if (data.page !== page) return;
  apps = data.apps;
  if (!apps) page = location.hash.slice(1);
  listHistory();
  mark();
});

const post = (message: ToPage) => channel.postMessage(message);

// ---- History ----

/** The history of one app. It keeps arriving, so only what is new gets added. */
class HistoryList {
  readonly element: HTMLElement;
  readonly #title = element("h2");
  readonly #list = element("ol");
  readonly #buttons = new Map<number, HTMLButtonElement>();
  readonly #controls: HTMLButtonElement[];
  readonly #act: (action: Action) => void;
  #viewing: number | null = null;

  constructor(app: string) {
    this.#act = (action) => post({ type: "act", page, app, action });
    this.#controls = [
      button(["Return to present"], () => this.#act({ type: "live" })),
      button(["Resume from here"], () => this.#act({ type: "resume" })),
    ];
    this.element = element("section", [element("div", [this.#title, ...this.#controls], "controls"), this.#list]);
  }

  update({ name, viewing, first, all, entries }: AppState, alone: boolean): void {
    const title = alone ? "History" : `History: ${name}`;
    if (this.#title.textContent !== title) this.#title.textContent = title;
    if (all) {
      this.#buttons.clear();
      this.#list.replaceChildren();
    }
    const added = entries.map(({ seq, text }) => {
      const entry = button([text], () => this.#act({ type: "travel", seq }));
      this.#buttons.set(seq, entry);
      return element("li", [entry]);
    });
    this.#list.prepend(...added.reverse());
    for (const [seq, entry] of this.#buttons) {
      if (seq >= first) break;
      entry.parentElement!.remove();
      this.#buttons.delete(seq);
    }
    for (const control of this.#controls) control.disabled = viewing === null;
    if (this.#viewing !== null) this.#buttons.get(this.#viewing)?.removeAttribute("aria-current");
    if (viewing !== null) this.#buttons.get(viewing)?.setAttribute("aria-current", "true");
    this.#viewing = viewing;
  }
}

const aside = element("aside");
const lists = new Map<string, HistoryList>();

function listHistory(): void {
  for (const id of lists.keys()) {
    if (!apps?.some((app) => app.id === id)) lists.delete(id);
  }
  for (const app of apps ?? []) {
    // If a later part arrived first, wait for all of it.
    if (!app.all && !lists.has(app.id)) continue;
    const history = lists.get(app.id) ?? new HistoryList(app.id);
    lists.set(app.id, history);
    history.update(app, apps!.length === 1);
  }
  const next = [...lists.values()].map((history) => history.element);
  // Replacing them loses the scroll position and focus, so do it only when they change.
  if (next.length > 0 && next.length === aside.children.length && next.every((e, i) => e === aside.children[i])) return;
  aside.replaceChildren(
    ...(next.length ? next : [element("p", [apps ? "No app is running yet" : "Not connected to the app's page"])]),
  );
}

// ---- Current positions ----

const positionsIn = (scenario: string) =>
  (apps ?? []).flatMap(({ positions, viewing }) =>
    positions.filter((p) => p.scenario === scenario).map(({ step }) => ({ step, viewing })),
  );
let shown: ScenarioReport | null = null;
/** The step last shown in the diagram. Scrolls into view only when it changes. */
let marked = "";
const status = element("p", [], "status");
status.role = "status";
const nav = element("nav");
const body = element("div", [], "content");
const flow = element("div", [body], "flow");

function statusOf(scenario: ScenarioReport): string {
  if (!apps) return "Not connected to the app's page";
  const here = positionsIn(scenario.name);
  if (here.length === 0) return "Not running now";
  const steps = here.map(({ step }) => step).join(", ");
  const { viewing } = here[0]!;
  return viewing === null ? `Current step: ${steps}` : `Step at history #${viewing}: ${steps}`;
}

/** Updates only the marks for the current positions, without redrawing the diagram. */
function mark(): void {
  for (const label of nav.querySelectorAll("small")) {
    const here = positionsIn(label.dataset.scenario!);
    label.textContent = here.length ? `: ${here.map(({ step }) => step).join(", ")}` : "";
  }
  if (!shown) return;
  const text = statusOf(shown);
  if (status.textContent !== text) status.textContent = text;

  const here = new Map(positionsIn(shown.name).map(({ step, viewing }) => [`s${shown!.steps.indexOf(step)}`, viewing]));
  const nodes = [...document.querySelectorAll<SVGGElement>(".diagram .node")];
  for (const node of nodes) {
    const viewing = here.get(node.dataset.id!);
    node.classList.toggle("current", viewing !== undefined);
    node.classList.toggle("past", typeof viewing === "number");
  }
  const now = `${shown.name} ${[...here.keys()]}`;
  if (now === marked) return;
  marked = now;
  const current = nodes.find((node) => node.classList.contains("current"));
  if (!current) return;
  const { top, bottom, left, right } = current.getBoundingClientRect();
  const area = flow.getBoundingClientRect();
  const visible =
    top >= nav.getBoundingClientRect().bottom && bottom <= area.bottom && left >= area.left && right <= area.right;
  if (!visible) current.scrollIntoView({ block: "center", inline: "center" });
}

// ---- Diagram ----

let drawn = 0;

async function show(into: HTMLElement, scenario: ScenarioReport): Promise<void> {
  const turn = ++drawn;
  const diagram = element("div", [], "diagram");
  if (globalThis.mermaid) {
    try {
      diagram.innerHTML = (await globalThis.mermaid.render(`diagram${turn}`, scenario.diagram)).svg;
    } catch (error) {
      diagram.append(element("p", [`Could not draw the diagram: ${error}`], "error"));
    }
  } else {
    diagram.append(
      element("p", [
        "Showing the diagram requires mermaid. Install it with the following command, then reopen this page.",
      ]),
      element("pre", [element("code", ["npm install -D mermaid@13"])]),
    );
  }
  if (turn !== drawn) return; // Another scenario was chosen while drawing.
  into.replaceChildren(
    element("p", [scenario.location], "location"),
    status,
    diagram,
    ...(scenario.notes.length ? [list(scenario.notes)] : []),
    ...scenario.tables.map(table),
  );
  shown = scenario;
  mark();
}

async function start(): Promise<void> {
  const response = await fetch("flow.json");
  const result: Report & { error?: string } = await response.json();
  if (result.error) throw new Error(result.error);
  const { scenarios, findings, unread } = result;
  if (scenarios.length === 0) {
    body.append(element("p", ["No scenarios found. Open the app's page first."]));
    return;
  }

  globalThis.mermaid?.initialize({
    startOnLoad: false,
    theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "default",
    // Shrinking it makes the text unreadable, so keep the original size and let it scroll.
    flowchart: { useMaxWidth: false },
  });
  const content = element("main");
  const buttons = scenarios.map((scenario) => {
    const step = element("small");
    step.dataset.scenario = scenario.name;
    return button([scenario.name, step], () => select(scenario));
  });
  const select = (scenario: ScenarioReport) => {
    sessionStorage.setItem(SELECTED, scenario.name);
    buttons.forEach((button, i) => (button.ariaCurrent = String(scenarios[i] === scenario)));
    return show(content, scenario);
  };
  nav.append(...buttons);
  body.append(nav, content);
  for (const [title, items] of [
    ["Could not be read (missing from the diagram)", unread],
    ["Things to check", findings],
  ] as const) {
    if (items.length) body.append(element("h2", [title]), list(items));
  }
  const last = sessionStorage.getItem(SELECTED);
  await select(scenarios.find(({ name }) => name === last) ?? scenarios[0]!);
}

document.body.append(aside, flow);
listHistory();
post({ type: "hello" });
start().catch((error) => {
  body.append(element("p", [`Could not analyze the code\n${error.message}`], "error"));
});

// When the code changes, reload in the same way as the app's page.
import.meta.hot?.accept();
// Changes to views are applied in place without a reload, so reload the diagram from here.
import.meta.hot?.on("vite:afterUpdate", ({ updates }) => {
  if (updates.some(({ type }) => type === "js-update")) location.reload();
});
