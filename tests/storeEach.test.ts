import { expect, test } from "vitest";
import {
  at,
  bind,
  callEach,
  command,
  createApp,
  editable,
  event,
  formatHistory,
  isEditable,
  isLocked,
  lock,
  maybe,
  own,
  query,
  scenario,
  store,
  storeEach,
  unlocked,
  when,
  type AppOptions,
  type Start,
} from "../src/index.ts";
import { reload } from "./helpers.ts";

type Item = { id: string; text: string };
const List = store("list", {
  state: {
    items: [
      { id: "x", text: "1" },
      { id: "y", text: "2" },
    ] as Item[],
  },
});
const Root = store("root", { children: [List] });
const items = query(List, (s) => s.items);
const Put = command("Put", List, (s, item: Item) => {
  s.items = s.items.map((old) => (old.id === item.id ? item : old));
});
const Remove = command("Remove", List, (s, id: string) => {
  s.items = s.items.filter((item) => item.id !== id);
});
const Draft = storeEach("draft", { state: { text: "", at: { city: "" } } });
const Append = command("Append", Draft, (s, text: string) => {
  s.text += text;
});
const Save = event<string>("Save");
const Mark = event<string>("Mark");
const Freeze = event<string>("Freeze");

const row = scenario<{ editing: Start<Item>; frozen: Item }>("row", Root, "editing", ({ during }) => ({
  ...during(({ id, text }: Item) => [own(at(Draft, id), { text, at: { city: "" } })], {
    editing: (item) => {
      const draft = at(Draft, item.id);
      const mine = (id: string) => id === item.id;
      return [
        editable(draft),
        when(Mark).do(($, id) => (mine(id) ? $.sendOrSkip(at(Append, id), "!") : $.stay())),
        when(Save).do(($, id) => (mine(id) ? $.sendOrSkip(Put, { id, text: $.ask(draft).text }) : $.stay())),
        when(Freeze).do(($, id) => (mine(id) ? $.to("frozen", item) : $.stay())),
      ];
    },
    frozen: ({ id }) => [lock(at(Draft, id))],
  }),
}));
const all = scenario<{ on: {} }>("all", Root, "on", {
  on: () => [callEach(row, items, { key: (item) => item.id, input: (item) => item })],
});
const create = (options: Partial<AppOptions> = {}) => createApp({ root: Root, scenarios: [all], ...options });
const [x, y] = [at(Draft, "x"), at(Draft, "y")];

test("places one per item, and input and commands reach only that one", () => {
  const app = create();
  app.input(bind(x, "text"), "a");
  app.input(bind(y, "at", "city"), "Tokyo");
  app.emit(Mark, "x");
  app.emit(Save, "x");
  expect([app.ask(x), app.ask(y)]).toEqual([
    { text: "a!", at: { city: "" } },
    { text: "2", at: { city: "Tokyo" } },
  ]);
  expect(app.ask(List).items).toEqual([
    { id: "x", text: "a!" },
    { id: "y", text: "2" },
  ]);
  app.trySend(at(Append, "y"), "?");
  expect(app.ask(y).text).toBe("2?");
  expect(formatHistory(app.history.slice(1, 4))).toBe(`#1 input draft[x].text
   changed: root/draft[x]
#2 input draft[y].at.city
   changed: root/draft[y]
#3 emit Mark
   sent: Append
   changed: root/draft[x]`);
});

test("whether input is accepted and locks are separate for each item", () => {
  const app = create();
  const seen: unknown[] = [];
  app.subscribe(isEditable(x), () => seen.push("x"));
  app.subscribe(isEditable(y), (value) => seen.push(value));
  app.emit(Freeze, "y");
  expect(seen).toEqual([false]);
  expect([x, y].map((draft) => app.ask(isLocked(draft)))).toEqual([false, true]);
  app.input(bind(y, "text"), "ignored");
  app.trySend(at(Append, "y"), "ignored").locked(() => {});
  expect(app.ask(y).text).toBe("2");
});

test("can be restored and time traveled, and goes away with its item", () => {
  const first = create();
  first.input(bind(x, "text"), "draft");
  first.emit(Freeze, "y");
  expect(Object.keys(first.snapshot().stores)).toEqual(["root", "root/list", "root/draft[x]", "root/draft[y]"]);
  const app = create({ snapshot: reload(first.snapshot()) });
  expect([app.ask(x).text, app.ask(isLocked(y))]).toEqual(["draft", true]);
  app.trySend(Remove, "x");
  expect([app.ask(maybe(x)), app.ask(y).text]).toEqual([null, "2"]);
  expect(() => app.ask(x)).toThrow("does not exist right now");
  app.input(bind(x, "text"), "late input");
  expect(app.history.at(-1)!.blocked).toEqual({ reason: "inactive" });
  app.travel(0);
  expect(app.ask(x).text).toBe("draft");
});

test("can wait for the lock on one item to be released", () => {
  const Go = event("Go");
  const holder = scenario<{ on: {}; off: {} }>("holder", Root, "on", {
    on: () => [own(x), own(y), lock(x), when(Go).do(($) => $.to("off"))],
    off: () => [own(x), own(y)],
  });
  const waiter = scenario<{ waiting: {}; done: {} }>("waiter", Root, "waiting", {
    waiting: () => [when(unlocked(x)).do(($) => $.to("done"))],
    done: () => [],
  });
  const app = create({ scenarios: [holder, waiter] });
  expect(app.ask(waiter).step).toBe("waiting");
  app.emit(Go);
  expect(app.ask(waiter).step).toBe("done");
});

test("converts old saved data with migrate", () => {
  const Old = storeEach("memo", { state: { n: 1 } });
  const New = storeEach("memo", { state: { s: "" }, migrate: [(old: { n: number }) => ({ s: String(old.n) })] });
  const make = (memo: () => ReturnType<typeof own>, snapshot?: any) =>
    createApp({
      root: Root,
      scenarios: [scenario<{ on: {} }>("s", Root, "on", { on: () => [memo()] })],
      ...(snapshot && { snapshot }),
    });
  const saved = reload(make(() => own(at(Old, "a"), { n: 5 })).snapshot());
  const app = make(() => own(at(New, "a")), saved);
  expect(app.ask(at(New, "a"))).toEqual({ s: "5" });
  expect(make(() => own(at(New, "a")), reload(app.snapshot())).ask(at(New, "a"))).toEqual({ s: "5" });
});

test("listing keys tells nested items apart", () => {
  type Comment = { id: string; replies: string[] };
  const Comments = store("comments", {
    state: {
      items: [
        { id: "a", replies: ["1", "2"] },
        { id: "b", replies: ["1"] },
      ] as Comment[],
    },
  });
  const Drop = command("Drop", Comments, (s, id: string) => {
    s.items = s.items.filter((comment) => comment.id !== id);
  });
  const Reply = storeEach("reply", { keys: ["commentId", "replyId"], state: { text: "" } });
  const reply = scenario<{ on: Start<{ comment: string; id: string }> }>("reply", Comments, "on", {
    on: ({ comment, id }) => [own(at(Reply, comment, id)), editable(at(Reply, comment, id))],
  });
  const comment = scenario<{ on: Start<{ id: string }> }>("comment", Comments, "on", {
    on: ({ id }) => [
      callEach(
        reply,
        query(Comments, (s) => s.items.find((c) => c.id === id)?.replies ?? []),
        {
          key: (replyId) => replyId,
          input: (replyId) => ({ comment: id, id: replyId }),
        },
      ),
    ],
  });
  const every = scenario<{ on: {} }>("every", Comments, "on", {
    on: () => [
      callEach(
        comment,
        query(Comments, (s) => s.items),
        { key: (c) => c.id, input: ({ id }) => ({ id }) },
      ),
    ],
  });
  const make = (snapshot?: any) => createApp({ root: Comments, scenarios: [every], ...(snapshot && { snapshot }) });
  const first = make();
  first.input(bind(at(Reply, "a", "1"), "text"), "draft");
  const app = make(reload(first.snapshot()));
  expect([at(Reply, "a", "1"), at(Reply, "b", "1")].map((s) => app.ask(s).text)).toEqual(["draft", ""]);
  app.trySend(Drop, "a");
  expect(Object.keys(app.snapshot().stores)).toEqual(["comments", "comments/reply[b,1]"]);
});

test("characters used as separators in keys are not mixed up", () => {
  const Two = storeEach("two", { keys: ["a", "b"], state: {} });
  expect(at(Two, "a,b", "c")).not.toBe(at(Two, "a", "b,c"));
  expect(at(Two, "a/b]", 1)).toBe(at(Two, "a/b]", "1"));
  expect(at(Two, "a/b]", 1).name).toBe("two[a%2Fb%5D,1]");
  expect(() => (at as any)(Two, "a")).toThrow("takes 2 key(s) (a, b)");
  expect(() => store("a[b]")).toThrow("store name");
});

// Type checks. Not run; verified by typecheck.
export const types = () => {
  const app = create();
  const Two = storeEach("two", { keys: ["a", "b"], state: { on: false } });
  const Turn = command("Turn", Two, (s) => void (s.on = true));
  app.trySend(at(Turn, "1", 2));
  // @ts-expect-error Needs at
  app.ask(Draft);
  // @ts-expect-error Needs at
  app.ask(maybe(Draft));
  // @ts-expect-error Needs at
  bind(Draft, "text");
  // @ts-expect-error Needs at
  own(Draft);
  // @ts-expect-error Needs at
  editable(Draft);
  // @ts-expect-error Needs at
  app.trySend(Append, "a");
  // @ts-expect-error Can't be written in children
  store("p", { children: [Draft] });
  // @ts-expect-error Can't be used on an ordinary store
  at(List, "x");
  // @ts-expect-error Too few keys
  at(Two, "1");
  // @ts-expect-error Too few keys for a command
  at(Turn, "1");
  // @ts-expect-error Too many keys
  at(Draft, "1", "2");
  // @ts-expect-error Wrong type of value
  app.trySend(at(Append, "x"), 1);
  // @ts-expect-error No such field
  bind(at(Draft, "x"), "missing");
  // @ts-expect-error Doesn't match the state type
  own(at(Draft, "x"), { text: 1, at: { city: "" } });
  // @ts-expect-error The conversion's return value doesn't match the state type
  storeEach("m", { state: { a: "" }, migrate: [() => ({ a: 1 })] });
};
