// Mistakes that types can't prevent are reported with a reason, instead of causing something strange later.
import { describe, expect, test, vi } from "vitest";
import {
  call,
  command,
  createApp,
  event,
  maybe,
  onEnter,
  own,
  query,
  scenario,
  store,
  storeEach,
  when,
  type AppOptions,
  type Scenario,
} from "../src/index.ts";

const A = store("a", { state: { value: null as unknown } });
const B = store("b", { state: { n: 0 } });
const Root = store("root", { children: [A, B] });
const Put = command("Put", A, (s, value: unknown) => {
  s.value = value;
});
const AddB = command("AddB", B, (s) => {
  s.n += 1;
});
const Go = event("Go");
const create = (options: Partial<AppOptions> = {}) => createApp({ root: Root, ...options });
const idle = (name: string, owner = Root) => scenario<{ on: {} }>(name, owner, "on", { on: () => [] });

describe("values that cannot be saved", () => {
  const circular: Record<string, unknown> = {};
  circular.self = { back: circular };
  const cases: [string, unknown, string][] = [
    ["NaN", NaN, "a number that cannot be saved: NaN"],
    ["an infinite number", [1, -Infinity], "a number that cannot be saved: -Infinity"],
    ["a function inside an array", [{ f: () => 1 }], "cannot be saved: function"],
    ["undefined inside an array", [undefined], "cannot be saved: undefined"],
    ["a bigint", 1n, "cannot be saved: bigint"],
    ["an instance of a class", new Map(), "an object that cannot be saved: Map"],
    ["an object that contains itself", circular, "contains a circular reference"],
  ];

  test.each(cases)("%s cannot be put into state", (_, value, message) => {
    const app = create();
    expect(() => app.trySend(Put, value)).toThrow(message);
    expect(app.ask(A).value).toBe(null);
  });

  test.each(cases)("%s cannot be put into the data of a step", (_, value, message) => {
    const Open = event<unknown>("Open");
    const flow = scenario<{ closed: {}; open: { value: unknown } }>("flow", Root, "closed", {
      closed: () => [when(Open).do(($, value) => $.to("open", { value }))],
      open: () => [],
    });
    const app = create({ scenarios: [flow] });
    expect(() => app.emit(Open, value)).toThrow(message);
    expect(app.ask(flow).step).toBe("closed");
  });

  test("the message says where the value is", () => {
    expect(() => create().trySend(Put, { list: [0, { at: new Date() }] })).toThrow("root/a.value.list[1].at");
  });

  test("the same object in two places can be saved", () => {
    const shared = { n: 1 };
    const app = create();
    app.trySend(Put, [shared, { shared }]);
    expect(app.ask(A).value).toEqual([{ n: 1 }, { shared: { n: 1 } }]);
  });
});

describe("work without an end", () => {
  test.each([1, 2])("an event that keeps emitting itself %i at a time is stopped, and changes nothing", (times) => {
    const flow = scenario<{ on: {} }>("flow", Root, "on", {
      on: () => [
        when(Go).do(($) => {
          $.sendOrSkip(AddB);
          for (let i = 0; i < times; i++) $.emit(Go);
          return $.stay();
        }),
      ],
    });
    const app = create({ scenarios: [flow] });
    expect(() => app.emit(Go)).toThrow("without end");
    expect(app.ask(B).n).toBe(0);
  });
});

describe("the wrong time", () => {
  test("$ cannot be used once its handler has finished", () => {
    let late: any;
    let later: any;
    const flow = scenario<{ a: {}; b: {}; c: {} }>("flow", Root, "a", {
      a: () => [when(Go).do(($) => ((late = $), $.to("b")))],
      b: () => [onEnter(($) => ((later = $), $.to("c")))],
      c: () => [],
    });
    const app = create({ scenarios: [flow] });
    app.emit(Go);
    const before = app.snapshot();
    const uses: (() => unknown)[] = [
      () => late.emit(Go),
      () => late.to("a"),
      () => late.stay(),
      () => late.ask(B),
      () => late.newId(),
      () => late.now(),
      () => late.trySend(AddB),
      () => late.sendOrSkip(AddB),
      () => later.send(AddB),
    ];
    for (const use of uses) expect(use).toThrow('The $ of "flow" cannot be used after its handler has finished');
    expect(app.snapshot()).toBe(before);
  });

  test("the app cannot be operated from inside a command", () => {
    const app = create();
    const Nested = command("Nested", A, () => void app.trySend(AddB));
    expect(() => app.trySend(Nested)).toThrow("while state is being committed");
    app.trySend(AddB);
    expect(app.ask(B).n).toBe(1);
  });

  test("a disposed app cannot be operated", () => {
    const app = create();
    app.dispose();
    for (const use of [() => app.trySend(AddB), () => app.emit(Go), () => app.travel(0), () => app.returnToLive()]) {
      expect(use).toThrow("the app has been disposed");
    }
  });
});

describe("definitions", () => {
  test.each(["", "a/b", "a[b", "a]b"])('"%s" cannot be a name', (name) => {
    for (const define of [() => store(name), () => storeEach(name, { state: {} }), () => idle(name)]) {
      expect(define).toThrow("name cannot be empty or contain");
    }
  });

  test("two scenarios cannot have the same name", () => {
    expect(() => create({ scenarios: [idle("same"), idle("same")] })).toThrow('Duplicate scenario name: "same"');
  });

  test("a store cannot be placed twice at once", () => {
    const Form = store("form");
    const placing = (name: string, waits = [own(Form)]) => scenario<{ on: {} }>(name, Root, "on", { on: () => waits });
    expect(() => create({ scenarios: [placing("one", [own(Form), own(Form)])] })).toThrow("Duplicate store path");
    expect(() => create({ scenarios: [placing("one"), placing("two")] })).toThrow("Duplicate store path");
  });

  const calling = (name: string, owner: typeof Root, child: Scenario<any>) =>
    scenario<{ a: {}; b: {} }>(name, owner as any, "a", {
      a: () => [when(Go).do(($) => $.to("b"))],
      b: () => [call(child as Scenario<{ on: {} }>, {}, {})],
    });

  test("a scenario cannot call one whose owner is outside its own", () => {
    const app = create({ scenarios: [calling("small", A as any, idle("large"))] });
    expect(() => app.emit(Go)).toThrow('cannot access "root", which is outside "root/a"');
    const start = scenario<{ on: {} }>("start", A, "on", { on: () => [call(idle("large"), {}, {})] });
    expect(() => create({ scenarios: [start] })).toThrow('cannot access "root", which is outside "root/a"');
  });

  test("a query cannot read outside its store", () => {
    const outside = query(A, (_, ask) => ask(B).n);
    expect(() => create().ask(outside)).toThrow('A query cannot access "root/b", which is outside "root/a"');
  });

  test("a scenario running in two places cannot be read without saying which", () => {
    const shared = idle("shared");
    const app = create({ scenarios: [calling("one", Root, shared), calling("two", Root, shared)] });
    expect(app.ask(maybe(shared))).toBe(null);
    const onError = vi.fn();
    app.emit(Go);
    expect(() => app.ask(maybe(shared))).toThrow("running in more than one place");
    expect(onError).not.toHaveBeenCalled();
  });
});
