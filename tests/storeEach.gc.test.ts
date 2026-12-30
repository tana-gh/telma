import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import {
  at,
  bind,
  callEach,
  command,
  createApp,
  editable,
  own,
  query,
  scenario,
  store,
  storeEach,
  type Start,
} from "../src/index.ts";

setFlagsFromString("--expose-gc");
const gc: () => void = runInNewContext("gc");
/** Collects what nothing refers to, and gives the cleanup that follows time to run. */
async function collect(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const List = store("list", { state: { ids: ["x", "y"] } });
const ids = query(List, (s) => s.ids);
const SetIds = command("SetIds", List, (s, next: string[]) => {
  s.ids = next;
});
const Draft = storeEach("draft", { state: { text: "" } });
const Write = command("Write", Draft, (s, text: string) => {
  s.text = text;
});
const row = scenario<{ editing: Start<{ id: string }> }>("row", List, "editing", {
  editing: ({ id }) => [own(at(Draft, id)), editable(at(Draft, id))],
});
const rows = scenario<{ ready: {} }>("rows", List, "ready", {
  ready: () => [callEach(row, ids, { key: (id) => id, input: (id) => ({ id }) })],
});
// Without a history, nothing but the current state refers to a store.
const start = () => createApp({ root: List, scenarios: [rows], historyLimit: 0 });

test("keys no longer in use take up no memory", async () => {
  const count = 50_000;
  await collect();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < count; i++) at(Write, `key-${i}`);
  await collect();
  // Remembering them all took about 290 bytes each.
  expect((process.memoryUsage().heapUsed - before) / count).toBeLessThan(50);
});

test("messages to a removed item are dropped, whether or not it has been collected", async () => {
  const app = start();
  const send = () => {
    let refused = false;
    app.trySend(at(Write, "x"), "late").locked(() => (refused = true));
    app.input(bind(at(Draft, "x"), "text"), "late");
    return refused;
  };
  app.trySend(SetIds, ["y"]);
  const before = app.snapshot();
  const refused = send();
  await collect();
  expect(send()).toBe(refused);
  expect(app.snapshot()).toEqual(before);

  // When the item comes back, it is a new one that works as usual.
  app.trySend(SetIds, ["x", "y"]);
  expect(app.ask(at(Draft, "x")).text).toBe("");
  app.trySend(at(Write, "x"), "again");
  expect(app.ask(at(Draft, "x")).text).toBe("again");
});

test("subscribers keep being told after a collection", async () => {
  const app = start();
  const seen: string[] = [];
  app.subscribe(at(Draft, "x"), ({ text }) => seen.push(text));
  for (const text of ["1", "2", "3"]) {
    await collect();
    app.trySend(at(Write, "x"), text);
  }
  await collect();
  app.input(bind(at(Draft, "x"), "text"), "4");
  expect(seen).toEqual(["1", "2", "3", "4"]);
});

test("a store from a definition that no step places is still an error", () => {
  const Unplaced = storeEach("unplaced", { state: { text: "" } });
  expect(() => start().input(bind(at(Unplaced, "x"), "text"), "a")).toThrow("does not exist right now");
});
