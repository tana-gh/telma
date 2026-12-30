import {
  at,
  callEach,
  command,
  createApp,
  event,
  maybe,
  own,
  query,
  scenario,
  store,
  storeEach,
  when,
  type App,
  type Start,
} from "telmajs";
import { For, hydrate, mount, view } from "telmajs/dom";
import { createRouter, defineRoutes, RouterView } from "telmajs/router";
import { createServerApp } from "telmajs/server";

/** How long each run took, in milliseconds. Doesn't include the layout and painting that follow. */
type Times = Record<string, number[]>;

/** Runs body again and again for a while. prepare isn't measured. */
function measure(body: () => void, prepare = () => {}): number[] {
  const times: number[] = [];
  const end = performance.now() + 250;
  while (times.length < 2 || (times.length < 30 && performance.now() < end)) {
    prepare();
    // Moving and removing elements costs much more once they have been laid out, as they are on a real page.
    void document.body.offsetHeight;
    const start = performance.now();
    body();
    times.push(performance.now() - start);
  }
  return times;
}

/** For work too short to time on its own. Each result is the average of many runs in a row. */
function measureShort(body: () => void): number[] {
  let count = 1;
  const run = () => {
    const start = performance.now();
    for (let i = 0; i < count; i++) body();
    return performance.now() - start;
  };
  while (run() < 2) count *= 2;
  return measure(run).map((time) => time / count);
}

// ---- A table with three dynamic parts per row, one of which reads state outside the row ----

type Row = { id: number; label: string; price: number };
const List = store("list", { state: { rows: [] as Row[], selected: 0 } });
const Other = store("other", { state: { n: 0 } });
const Root = store("root", { children: [List, Other] });

const SetRows = command("SetRows", List, (s, rows: Row[]) => {
  s.rows = rows;
});
const Rename = command("Rename", List, (s, index: number) => {
  s.rows[index]!.label = s.rows[index]!.label === "a" ? "b" : "a";
});
const Select = command("Select", List, (s, id: number) => {
  s.selected = id;
});
const Tick = command("Tick", Other, (s) => {
  s.n += 1;
});

const Table = view(({ ask }) => (
  <div>
    <p>{ask(Other).n}</p>
    <ul>
      <For each={ask(List).rows} key={(row) => row.id}>
        {(row) => (
          <li class={ask(List).selected === row().id ? "on" : null}>
            <span>{row().label}</span>
            <b>{row().price}</b>
          </li>
        )}
      </For>
    </ul>
  </div>
));

let nextId = 1;
const makeRows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: nextId++, label: `Row ${i}`, price: i }));

function table(count: number): Times {
  const app = createApp({ root: Root, historyLimit: 20 });
  const unmount = mount(app, <Table />, document.body);
  let rows = makeRows(count);
  let next = rows;
  const show = () => app.trySend(SetRows, next);
  /** Measures going from the usual rows to what change makes of them. */
  const change = (make: (rows: Row[]) => Row[]) =>
    measure(show, () => {
      next = rows;
      show();
      next = make(rows);
    });
  const middle = count >> 1;
  const times = {
    create: measure(show, () => {
      app.trySend(SetRows, []);
      next = makeRows(count);
    }),
    "add 1 row at the top": change((rows) => [...makeRows(1), ...rows]),
    "add 1 row in the middle": change((rows) => rows.toSpliced(middle, 0, ...makeRows(1))),
    "remove 1 row": change((rows) => rows.toSpliced(middle, 1)),
    "move the last row to the top": change((rows) => [rows.at(-1)!, ...rows.slice(0, -1)]),
    "swap 2 rows": change((rows) => rows.with(1, rows.at(-2)!).with(-2, rows[1]!)),
    "delete all": change(() => []),
    "change 1 row": ((next = rows), show(), measureShort(() => app.trySend(Rename, middle))),
    "change selection": measureShort(() => app.trySend(Select, rows[nextId++ % count]!.id)),
    "unrelated change": measureShort(() => app.trySend(Tick)),
  };
  unmount();
  app.dispose();
  return times;
}

// ---- Scenarios started by callEach, each with its own store, and something reading the position of each ----

const Ids = store("ids", { state: { ids: [] as string[] } });
const Everything = store("everything", { children: [Ids, Other] });
const Draft = storeEach("draft", { state: { text: "" } });
const SetIds = command("SetIds", Ids, (s, ids: string[]) => {
  s.ids = ids;
});
const MoveAll = event("MoveAll");
const MoveOne = event<string>("MoveOne");
type Steps = { left: Start<{ id: string }>; right: { id: string } };
const item = scenario<Steps>("item", Everything, "left", ({ during }) => ({
  ...during(({ id }) => [own(at(Draft, id), { text: "" })], {
    left: ({ id }) => [
      when(MoveAll).do(($) => $.to("right", { id })),
      when(MoveOne).do(($, to) => (to === id ? $.to("right", { id }) : $.stay())),
    ],
    right: ({ id }) => [
      when(MoveAll).do(($) => $.to("left", { id })),
      when(MoveOne).do(($, to) => (to === id ? $.to("left", { id }) : $.stay())),
    ],
  }),
}));
const items = scenario<{ on: {} }>("items", Everything, "on", {
  on: () => [
    callEach(
      item,
      query(Ids, (s) => s.ids),
      { key: (id) => id, input: (id) => ({ id }) },
    ),
  ],
});

function scenarios(count: number): Times {
  const app = createApp({ root: Everything, scenarios: [items], historyLimit: 20 });
  const ids = Array.from({ length: count }, (_, i) => `i${i}`);
  for (const id of ids)
    app.watch(
      (ask) => ask(maybe(item, id))?.step,
      () => {},
    );
  const times = {
    "start all": measure(
      () => app.trySend(SetIds, ids),
      () => app.trySend(SetIds, []),
    ),
    "move all": measure(() => app.emit(MoveAll)),
    "move 1": measureShort(() => app.emit(MoveOne, ids[count >> 1]!)),
    "unrelated change": measureShort(() => app.trySend(Tick)),
  };
  app.dispose();
  return times;
}

// ---- Rendering on the server, and taking the HTML over ----

function server(count: number): Times {
  const rows = makeRows(count);
  const make = () => {
    const app = createServerApp({ root: Root });
    app.trySend(SetRows, rows);
    return app.finish(<Table />).html;
  };
  const html = make();
  const source = createApp({ root: Root, historyLimit: 0 });
  source.trySend(SetRows, rows);
  const snapshot = JSON.stringify(source.snapshot());
  const target = document.body.appendChild(document.createElement("div"));
  let app: App;
  let stop = () => {};
  const times = {
    "make HTML": measure(make),
    hydrate: measure(
      () => {
        stop = hydrate(app, <Table />, target);
      },
      () => {
        stop();
        app?.dispose();
        target.innerHTML = html;
        app = createApp({ root: Root, historyLimit: 0, snapshot: JSON.parse(snapshot) });
      },
    ),
  };
  stop();
  target.remove();
  return times;
}

// ---- Moving between pages: a list with a link in each row, and pages with a scenario of their own ----

const routes = defineRoutes({ path: "/", children: { list: { path: "" }, detail: { path: "items/:id" } } });
const Site = store("site", { children: [List, Other] });
const Text = store("text", { state: { value: "" } });
const reading = scenario<{ on: Start<{ id: string }> }>("reading", Site, "on", {
  on: ({ id }) => [own(Text, { value: id })],
});
const LinksView = view(({ ask }) => (
  <ul>
    <For each={ask(List).rows} key={(row) => row.id}>
      {(row) => (
        <li>
          <a href={routes.url("detail", { id: String(row().id) })}>{row().label}</a>
        </li>
      )}
    </For>
  </ul>
));
const DetailView = view(({ ask }) => <p>{ask(Text).value}</p>);

function router(count: number): Times {
  const app = createApp({
    root: Site,
    historyLimit: 20,
    router: createRouter(routes, {
      view: view(() => (
        <main>
          <RouterView />
        </main>
      )),
      missing: () => <p>Not found</p>,
      children: { list: { view: LinksView }, detail: { view: DetailView, scenarios: [reading] } },
    }),
  });
  app.trySend(SetRows, makeRows(count));
  const goToList = () => app.emit(routes.NavigateRequested, routes.to("list"));
  const goToDetail = (id: number) => app.emit(routes.NavigateRequested, routes.to("detail", { id: String(id) }));
  goToList();
  const unmount = mount(app, <RouterView />, document.body);
  let id = 0;
  const times = {
    "open the list": measure(goToList, () => goToDetail(1)),
    "leave the list": measure(() => goToDetail(1), goToList),
    "move between other pages": (goToDetail(1), measureShort(() => goToDetail(id++ % 7))),
  };
  unmount();
  app.dispose();
  return times;
}

const groups = { table, scenarios, server, router };
export type Group = keyof typeof groups;
Object.assign(globalThis, {
  runBench(group: Group, count: number): Times {
    groups[group](100); // Measure after the code has been optimized
    return groups[group](count);
  },
});
