import { describe, expect, test } from "vitest";
import { command, event, scenario, when } from "../src/index.ts";
import { A, AddA, AddB, create, Go, Root } from "./counters.ts";

describe("commits", () => {
  test("a failure partway through changes nothing", () => {
    const broken = scenario<{ idle: {}; next: {} }>("broken", Root, "idle", {
      idle: () => [
        when(Go).do(($) => {
          $.trySend(AddA, 1).to("next");
          throw new Error("Failed");
        }),
      ],
      next: () => [],
    });
    const app = create({ scenarios: [broken] });
    const before = app.snapshot();
    expect(() => app.emit(Go)).toThrow("Failed");
    expect(app.snapshot()).toBe(before);
    app.trySend(AddA, 5);
    expect(app.ask(A).n).toBe(5);
  });

  test("a scenario can pass an event to another scenario, and both commit together", () => {
    const Next = event<number>("Next");
    const first = scenario<{ idle: {} }>("first", Root, "idle", {
      idle: () => [when(Go).do(($) => $.emit(Next, 7).stay())],
    });
    const second = scenario<{ idle: {} }>("second", Root, "idle", {
      idle: () => [
        when(Next).do(($, n) =>
          $.trySend(AddA, n)
            .stay()
            .locked(($) => $.stay()),
        ),
      ],
    });
    const app = create({ scenarios: [second, first] });
    app.emit(Go);
    expect(app.ask(A).n).toBe(7);
    expect(app.history).toHaveLength(2);
  });

  test("values that cannot be saved cannot be put into state", () => {
    const SetDate = command("SetDate", A, (s) => {
      (s as any).at = new Date();
    });
    const app = create();
    expect(() => app.trySend(SetDate)).toThrow("root/a.at");
    expect(app.ask(A)).toEqual({ n: 0 });
  });
});

describe("the scope of stores", () => {
  test("a scenario cannot act outside its owner", () => {
    const outside = scenario<{ idle: {} }>("outside", A, "idle", {
      idle: () => [
        when(Go).do(($) =>
          $.trySend(AddB, 1)
            .stay()
            .locked(($) => $.stay()),
        ),
      ],
    });
    const app = create({ scenarios: [outside] });
    expect(() => app.emit(Go)).toThrow("outside");
  });
});
