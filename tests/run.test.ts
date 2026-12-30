import { describe, expect, test, vi } from "vitest";
import { run, scenario } from "../src/index.ts";
import { A, AddA, create, Root } from "./counters.ts";
import { flush } from "./helpers.ts";

describe("run", () => {
  type S = { working: {}; done: { by: string }; check: {} };
  const working = (task: () => Promise<string>, onRestore: "rerun" | "check") =>
    scenario<S>("work", Root, "working", {
      working: () => [
        run(task, undefined, {
          ok: ($, by) => $.send(AddA, 1).to("done", { by }),
          fail: ($) => $.to("done", { by: "fail" }),
          onRestore: onRestore === "rerun" ? "rerun" : ($) => $.to("check"),
        }),
      ],
      done: () => [],
      check: () => [],
    });

  test("exceptions thrown synchronously also reach fail", async () => {
    const work = working(() => {
      throw new Error("x");
    }, "rerun");
    const app = create({ scenarios: [work] });
    await flush();
    expect(app.ask(work)).toEqual({ step: "done", data: { by: "fail" } });
  });

  test("an error in ok changes nothing, and is told to onError", async () => {
    const broken = scenario<{ working: {}; done: {} }>("broken", Root, "working", {
      working: () => [
        run(async () => {}, undefined, {
          ok: ($) => {
            $.send(AddA, 1);
            throw new Error("mistake");
          },
          fail: ($) => $.to("done"),
          onRestore: "rerun",
        }),
      ],
      done: () => [],
    });
    const errors: string[] = [];
    const app = create({ scenarios: [broken], onError: (error) => errors.push(String(error)) });
    await flush();
    expect([errors, app.ask(broken).step, app.ask(A).n]).toEqual([["Error: mistake"], "working", 0]);
  });

  test("onRestore can move to another step instead of running again", async () => {
    const task = vi.fn(async () => "task");
    const work = working(task, "check");
    const app = create({
      scenarios: [work],
      snapshot: {
        stores: { root: {}, "root/a": { n: 0 }, "root/b": { n: 0 } },
        scenarios: { work: { step: "working", data: {} } },
      },
    });
    await flush();
    expect(task).not.toHaveBeenCalled();
    expect(app.ask(work).step).toBe("check");
  });

  test("work in progress continues while viewing the past", async () => {
    const work = working(async () => "task", "rerun");
    const app = create({ scenarios: [work] });
    const listener = vi.fn();
    app.subscribe(A, listener);
    app.travel(0);
    await flush();
    expect(app.ask(work).step).toBe("working");
    expect(listener).not.toHaveBeenCalled();
    app.returnToLive();
    expect(app.ask(work).step).toBe("done");
    expect(listener).toHaveBeenCalledWith({ n: 1 });
  });

  test("resuming from the latest point also runs the task again", () => {
    const task = vi.fn(() => new Promise<string>(() => {}));
    const app = create({ scenarios: [working(task, "rerun")] });
    app.travel(0);
    app.resumeHere();
    expect(task).toHaveBeenCalledTimes(2);
    expect(app.viewing).toBeNull();
  });
});
