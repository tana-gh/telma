import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { elapsed, event, reached, scenario, when, type Snapshot } from "../src/index.ts";
import { reload } from "./helpers.ts";
import { List, Locked, locker, Log, Root, start, Unlocked } from "./items.ts";

describe("conditions on time", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const Stop = event("Stop");
  type Timer = { idle: {}; short: {}; until: { time: number }; end: {} };
  const Go = event<"short" | "until">("Go");
  const Stay = event("Stay");
  const timer = scenario<Timer>("timer", Root, "idle", {
    idle: () => [when(Go).do(($, to) => (to === "short" ? $.to("short") : $.to("until", { time: $.now() + 1000 })))],
    short: () => [
      when(elapsed(1000)).do(($) => $.send(Log, "ok").to("end")),
      when(Stop).do(($) => $.to("idle")),
      when(Stay).do(($) => $.stay()),
    ],
    until: ({ time }) => [when(reached(time)).do(($) => $.to("end")), when(Stay).do(($) => $.to("until", { time }))],
    end: () => [],
  });
  const setup = (snapshot?: Snapshot) => start({ scenarios: [timer, locker], ...(snapshot && { snapshot }) }).app;

  test("elapsed keeps counting while staying, and stops on leaving", () => {
    const app = setup();
    app.emit(Go, "short");
    vi.advanceTimersByTime(900);
    app.emit(Stay);
    vi.advanceTimersByTime(99);
    expect(app.ask(timer).step).toBe("short");
    vi.advanceTimersByTime(1);
    expect(app.ask(timer).step).toBe("end");
    expect(app.history.at(-1)!.cause).toEqual({ type: "when", name: "elapsed(1000)" });

    const other = setup();
    other.emit(Go, "short");
    other.emit(Stop);
    expect(vi.getTimerCount()).toBe(0);
    other.emit(Go, "short");
    other.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("if locked when the time comes, waits for the release", () => {
    const app = setup();
    app.emit(Go, "short");
    app.emit(Locked);
    vi.advanceTimersByTime(5000);
    expect(app.ask(timer).step).toBe("short");
    app.emit(Unlocked);
    expect(app.ask(timer).step).toBe("end");
    expect(app.ask(List).log).toEqual(["ok"]);
  });

  test("after restoring, elapsed counts from the start while reached keeps its time", () => {
    for (const [to, wait] of [
      ["short", 1000],
      ["until", 400],
    ] as const) {
      const first = setup();
      first.emit(Go, to);
      vi.advanceTimersByTime(600);
      const app = setup(reload(first.snapshot()));
      vi.advanceTimersByTime(wait - 1);
      expect(app.ask(timer).step).toBe(to);
      vi.advanceTimersByTime(1);
      expect(app.ask(timer).step).toBe("end");
    }
  });

  test("reached keeps its time when moving again, and runs right away if it has passed", () => {
    const app = setup();
    app.emit(Go, "until");
    vi.advanceTimersByTime(600);
    app.emit(Stay);
    vi.advanceTimersByTime(400);
    expect(app.ask(timer).step).toBe("end");

    const first = setup();
    first.emit(Go, "until");
    const snapshot = reload(first.snapshot());
    first.dispose();
    vi.setSystemTime(Date.now() + 10_000);
    expect(setup(snapshot).ask(timer).step).toBe("end");
  });

  test("can wait longer than setTimeout's limit", () => {
    const month = 30 * 24 * 3600 * 1000;
    const long = scenario<{ a: {}; b: {} }>("long", Root, "a", {
      a: () => [when(elapsed(month)).do(($) => $.to("b"))],
      b: () => [],
    });
    const { app } = start({ scenarios: [long] });
    vi.advanceTimersByTime(month - 1);
    expect(app.ask(long).step).toBe("a");
    vi.advanceTimersByTime(1);
    expect(app.ask(long).step).toBe("b");
    expect(() => elapsed(Number.NaN)).toThrow("NaN");
  });
});
