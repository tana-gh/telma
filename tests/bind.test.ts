import { expect, test } from "vitest";
import {
  bind,
  command,
  createApp,
  editable,
  event,
  formatHistory,
  isEditable,
  lock,
  own,
  scenario,
  secret,
  store,
  when,
  type Scenario,
} from "../src/index.ts";

type Kind = "a" | "b";
const Form = store("form", {
  state: { text: "", on: false, n: 0, kind: "a" as Kind, maybe: null as string | null, pin: secret("") },
});
const Other = store("other", { state: { text: "" } });
const Root = store("root", { children: [Form, Other] });
const Next = event("Next");
const Hold = event("Hold");
const text = bind(Form, "text");

const flow = scenario<{ open: {}; closed: {} }>("flow", Root, "open", {
  open: () => [editable(Form), when(Next).do(($) => $.to("closed"))],
  closed: () => [when(Next).do(($) => $.to("open"))],
});
const create = (...scenarios: Scenario<any>[]) => createApp({ root: Root, scenarios });

test("accepts input only during steps that contain editable", () => {
  const app = create(flow);
  const seen: boolean[] = [];
  app.subscribe(isEditable(Form), (value) => seen.push(value));
  app.input(text, "a");
  app.input(bind(Form, "on"), true);
  expect(app.ask(Form)).toMatchObject({ text: "a", on: true });
  app.emit(Next);
  app.input(text, "b");
  expect(app.ask(Form).text).toBe("a");
  expect(app.history.at(-1)!.blocked).toEqual({ reason: "readonly" });
  app.emit(Next);
  app.input(text, "c");
  expect(app.ask(Form).text).toBe("c");
  expect(seen).toEqual([false, true]);
  expect(formatHistory(app.history.slice(1, 5))).toBe(
    `#1 input form.text
   changed: root/form
#2 input form.on
   changed: root/form
#3 emit Next
   moved: flow open -> closed
#4 input form.text
   refused: this step does not accept input`,
  );
});

test("without a scenario nothing can be entered, and editable on a parent covers its descendants", () => {
  const none = create();
  none.input(text, "a");
  expect(none.ask(Form).text).toBe("");
  const all = create(scenario<{ s: {} }>("all", Root, "s", { s: () => [editable(Root)] }));
  all.input(bind(Other, "text"), "a");
  expect(all.ask(Other).text).toBe("a");
});

test("refused if another scenario holds a lock, accepted if the lock is its own", () => {
  const holder = scenario<{ idle: {}; held: {} }>("holder", Root, "idle", {
    idle: () => [when(Hold).do(($) => $.to("held"))],
    held: () => [lock(Form)],
  });
  const app = create(flow, holder);
  app.emit(Hold);
  expect(app.ask(isEditable(Form))).toBe(false);
  app.input(text, "a");
  expect(app.ask(Form).text).toBe("");
  expect(app.history.at(-1)!.blocked).toEqual({ reason: "locked", by: "holder" });

  const both = create(scenario<{ s: {} }>("both", Root, "s", { s: () => [lock(Form), editable(Form)] }));
  both.input(text, "a");
  expect(both.ask(Form).text).toBe("a");
});

test("stores placed with own accept input, and input after they are gone is dropped", () => {
  const Draft = store("draft", { state: { text: "" } });
  const edit = scenario<{ open: {}; closed: {} }>("edit", Root, "open", {
    open: () => [own(Draft), editable(Draft), when(Next).do(($) => $.to("closed"))],
    closed: () => [],
  });
  const app = create(edit);
  app.input(bind(Draft, "text"), "a");
  expect(app.ask(Draft).text).toBe("a");
  app.emit(Next);
  app.input(bind(Draft, "text"), "b");
  expect(app.history.at(-1)!.blocked).toEqual({ reason: "inactive" });
  expect(app.ask(isEditable(Draft))).toBe(false);
});

test("when input makes a condition hold, the scenario moves on", () => {
  const app = create(
    scenario<{ a: {}; b: {} }>("s", Root, "a", {
      a: () => [editable(Form), when(Form, (s) => s.text.length === 2).do(($) => $.to("b"))],
      b: () => [],
    }),
  );
  app.input(text, "a");
  app.input(text, "ab");
  app.input(text, "abc"); // Not accepted in b
  expect(app.ask(Form).text).toBe("ab");
});

const Rows = store("rows", {
  state: {
    address: { city: "", geo: { ok: false } },
    items: [
      { id: "x", text: "1", sub: [{ id: 1, memo: "" }] },
      { id: "y", text: "2", sub: [] },
    ] as {
      id: string;
      text: string;
      sub: { id: number; memo: string }[];
    }[],
    map: { a: { t: "" } } as Record<string, { t: string }>,
    plain: [] as { text: string }[],
    chosen: null as { t: string } | null,
    either: { type: "a", a: "" } as { type: "a"; a: string } | { type: "b"; b: string },
    tree: { id: "t", label: "", children: [] } as Tree,
    "a.b": "",
  },
});
type Tree = { id: string; label: string; children: Tree[] };
const Sort = command("Sort", Rows, (s) => void s.items.reverse());
const Remove = command("Remove", Rows, (s, id: string) => {
  s.items = s.items.filter((item) => item.id !== id);
});

test("nested objects, array items and Records accept input too", () => {
  const app = createApp({
    root: Rows,
    scenarios: [scenario<{ s: {} }>("s", Rows, "s", { s: () => [editable(Rows)] })],
  });
  app.input(bind(Rows, "address", "city"), "Tokyo");
  app.input(bind(Rows, "address", "geo", "ok"), true);
  app.input(bind(Rows, "map", "a", "t"), "in map");
  app.input(bind(Rows, "a.b"), "dotted");
  app.input(bind(Rows, "items", "x", "sub", 1, "memo"), "nested");
  expect(app.ask(Rows)).toMatchObject({
    address: { city: "Tokyo", geo: { ok: true } },
    map: { a: { t: "in map" } },
    "a.b": "dotted",
  });
  const y = bind(Rows, "items", "y", "text");
  app.trySend(Sort);
  app.input(y, "after reordering");
  expect(app.ask(Rows).items.map(({ id, text }) => [id, text])).toEqual([
    ["y", "after reordering"],
    ["x", "1"],
  ]);
  expect(app.ask(Rows).items[1]!.sub[0]!.memo).toBe("nested");
  expect(app.history.at(-1)!.cause.name).toBe("rows.items.y.text");

  app.trySend(Remove, "y");
  const before = app.ask(Rows);
  app.input(y, "after removal");
  expect(app.history.at(-1)!.blocked).toEqual({ reason: "inactive" });
  app.input(bind(Rows, "map", "constructor", "t"), "no such field");
  expect(app.ask(Rows)).toBe(before);
});

// Type checks. Not run; verified by typecheck.
export const types = () => {
  // @ts-expect-error No such field
  bind(Form, "missing");
  // @ts-expect-error Numbers need converting
  bind(Form, "n");
  // @ts-expect-error Any other string could be entered into a fixed set of strings
  bind(Form, "kind");
  // @ts-expect-error null can't be shown in an input
  bind(Form, "maybe");
  // @ts-expect-error Secret values need converting
  bind(Form, "pin");
  bind(Rows, "tree", "children", "c", "label");
  // @ts-expect-error Ends partway
  bind(Rows, "address");
  // @ts-expect-error No such nested field
  bind(Rows, "address", "missing");
  // @ts-expect-error Items can't be chosen by index
  bind(Rows, "items", 0, "text");
  // @ts-expect-error An item's id can't be changed
  bind(Rows, "items", "x", "id");
  // @ts-expect-error Items without an id
  bind(Rows, "plain", 0, "text");
  // @ts-expect-error May be null
  bind(Rows, "chosen", "t");
  // @ts-expect-error A field that exists in only one of the cases
  bind(Rows, "either", "a");
  // @ts-expect-error Wrong type of value
  create().input(bind(Rows, "address", "geo", "ok"), "x");
  // @ts-expect-error Wrong type of value
  create().input(text, 1);
};
