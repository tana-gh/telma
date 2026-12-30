import { describe, expect, test, vi } from "vitest";
import {
  command,
  createApp,
  event,
  formatHistory,
  listen,
  lock,
  run,
  scenario,
  store,
  when,
  type Out,
  type Snapshot,
} from "../src/index.ts";
import { flush, reload } from "./helpers.ts";
import { List, Locked, locker, Log, Root, start, Unlocked } from "./items.ts";

describe("listen", () => {
  type Feed = { on: {}; off: {} };
  const setup = (snapshot?: Snapshot, immediate?: (out: Out<string>) => void) => {
    const opened: { from: number; out: Out<string>; closed: boolean }[] = [];
    const source = ({ from }: { from: number }, out: Out<string>) => {
      const connection = { from, out, closed: false };
      opened.push(connection);
      immediate?.(out);
      return () => {
        connection.closed = true;
        out.fail(new Error("After closing"));
      };
    };
    const feed = scenario<Feed>("feed", Root, "on", {
      on: () => [
        listen(source, (ask) => ({ from: ask(List).log.length }), {
          next: ($, text) => (text === "stop" ? $.to("off") : text === "" ? $.stay() : $.send(Log, text).stay()),
          fail: ($) => $.send(Log, "lost").to("off"),
        }),
      ],
      off: () => [when(Retry).do(($) => $.to("on"))],
    });
    return { ...start({ scenarios: [feed, locker], ...(snapshot && { snapshot }) }), opened, feed };
  };
  const Retry = event("Retry");
  const logOf = (app: ReturnType<typeof setup>["app"]) => app.ask(List).log.join();

  test("keeps receiving while staying, disconnects on leaving, and passes where to continue when reconnecting", () => {
    const { app, opened, errors } = setup();
    opened[0]!.out.next("a");
    opened[0]!.out.next("b");
    expect(logOf(app)).toBe("a,b");
    expect(opened).toHaveLength(1);
    expect(app.history.at(-1)!.cause).toEqual({ type: "next", name: "source", payload: "b" });
    opened[0]!.out.next("stop");
    expect(opened[0]!.closed).toBe(true);
    expect(opened[0]!.out.signal.aborted).toBe(true);
    opened[0]!.out.next("arrived late");
    app.emit(Retry);
    expect(opened[1]!.from).toBe(2);
    expect(logOf(app)).toBe("a,b");
    app.dispose();
    expect(opened[1]!.closed).toBe(true);
    expect(errors).toEqual([]);
  });

  test("runs fail just once when disconnected", () => {
    const { app, opened, feed } = setup();
    opened[0]!.out.fail();
    opened[0]!.out.fail();
    expect(app.ask(feed).step).toBe("off");
    expect(logOf(app)).toBe("lost");
  });

  test("while locked, both values and the disconnection wait in the order they arrived", () => {
    const { app, opened, feed } = setup();
    app.emit(Locked);
    const { out } = opened[0]!;
    out.next("a");
    expect(formatHistory(app.history.slice(-1))).toContain("waiting: locked by locker");
    out.next(""); // Even a value with nothing to send doesn't overtake.
    out.next("b");
    out.fail();
    out.next("after it was lost");
    expect(logOf(app)).toBe("");
    expect(app.ask(feed).step).toBe("on");
    app.emit(Unlocked);
    expect(logOf(app)).toBe("a,b,lost");
    expect(app.ask(feed).step).toBe("off");
  });

  test("later values do not get ahead when something else changes meanwhile", () => {
    const { app, opened, feed } = setup();
    app.emit(Locked);
    opened[0]!.out.next("a");
    opened[0]!.out.next("stop");
    app.emit(event("Unrelated"));
    expect(app.ask(feed).step).toBe("on");
    app.emit(Unlocked);
    expect(logOf(app)).toBe("a");
    expect(app.ask(feed).step).toBe("off");
  });

  test("keeps the order even when refused again by another lock", () => {
    const Other = store("other", { state: { log: [] as string[] } });
    const Both = store("both", { children: [List, Other] });
    const LogOther = command("LogOther", Other, (s, text: string) => void s.log.push(text));
    const [ReleaseList, ReleaseOther] = [event("ReleaseList"), event("ReleaseOther")];
    const holder = (name: string, target: typeof List | typeof Other, release: typeof ReleaseList) =>
      scenario<{ held: {}; free: {} }>(name, Both, "held", {
        held: () => [lock(target as typeof List), when(release).do(($) => $.to("free"))],
        free: () => [],
      });
    let out!: Out<string>;
    const feed = scenario<{ on: {} }>("feed", Both, "on", {
      on: () => [
        listen(
          (_: null, o: Out<string>) => void (out = o),
          () => null,
          {
            // Only b isn't blocked by the second lock.
            next: ($, text) =>
              text === "b" ? $.send(Log, text).stay() : $.send(Log, text).send(LogOther, text).stay(),
            fail: ($) => $.to("on"),
          },
        ),
      ],
    });
    const app = createApp({
      root: Both,
      scenarios: [feed, holder("h1", List, ReleaseList), holder("h2", Other, ReleaseOther)],
    });
    for (const text of ["a", "b", "c"]) out.next(text);
    app.emit(ReleaseList);
    expect(app.ask(List).log).toEqual([]);
    app.emit(ReleaseOther);
    expect(app.ask(List).log).toEqual(["a", "b", "c"]);
  });

  test("what arrives while still connecting is also processed in order", () => {
    const { app, errors } = setup(undefined, (out) => {
      for (let i = 0; i < 1500; i++) out.next(String(i));
    });
    expect(app.ask(List).log).toEqual(Array.from({ length: 1500 }, (_, i) => String(i)));
    expect(errors).toEqual([]);
  });

  test("what arrives inside a notification is processed after it ends", async () => {
    const { app, opened, errors } = setup();
    let sent = false;
    app.subscribe(List, () => {
      if (sent) return;
      sent = true;
      opened[0]!.out.next("b");
      opened[0]!.out.next("c");
    });
    opened[0]!.out.next("a");
    await flush();
    expect(logOf(app)).toBe("a,b,c");
    expect(errors).toEqual([]);
  });

  test("an exception while connecting becomes a fail, and disconnecting over and over is stopped", () => {
    const { app } = setup(undefined, () => {
      throw new Error("Cannot open");
    });
    expect(app.history.at(-1)!.cause).toMatchObject({ type: "fail", name: "source" });

    const loop = scenario<{ a: {} }>("loop", Root, "a", {
      a: () => [
        listen(
          (_: null, out: Out<string>) => out.fail(),
          () => null,
          { next: ($) => $.stay(), fail: ($) => $.to("a") },
        ),
      ],
    });
    const { errors } = start({ scenarios: [loop] });
    expect(String(errors[0])).toContain("without end");
  });

  test("restoring connects from where the saved state left off", () => {
    const first = setup();
    first.opened[0]!.out.next("a");
    const second = setup(reload(first.app.snapshot()));
    expect(second.opened.map((o) => o.from)).toEqual([1]);
  });
});

test("an error in the function that makes the arguments of listen is a fail", () => {
  const source = vi.fn(() => {});
  const live = scenario<{ on: {}; failed: { message: string } }>("live", Root, "on", {
    on: () => [
      listen(
        source,
        (): number => {
          throw new Error("no arguments");
        },
        {
          next: ($) => $.stay(),
          fail: ($, error) => $.to("failed", { message: String(error) }),
        },
      ),
    ],
    failed: () => [],
  });
  const onError = vi.fn();
  const app = createApp({ root: Root, scenarios: [live], onError });
  expect(app.ask(live)).toMatchObject({ step: "failed", data: { message: "Error: no arguments" } });
  expect([source.mock.calls.length, onError.mock.calls.length]).toEqual([0, 0]);
});

test("nothing starts once a listener has disposed the app", () => {
  const work = vi.fn(async () => {});
  const source = vi.fn(() => {});
  const page = scenario<{ idle: {}; busy: {} }>("page", Root, "idle", {
    idle: () => [when(Locked).do(($) => $.to("busy"))],
    busy: () => [
      run(work, {}, { ok: ($) => $.to("idle"), fail: ($) => $.to("idle"), onRestore: "rerun" }),
      listen(source, () => ({}), { next: ($) => $.stay(), fail: ($) => $.to("idle") }),
    ],
  });
  const app = createApp({ root: Root, scenarios: [page] });
  app.onCommit(() => app.dispose());
  app.emit(Locked);
  expect([work.mock.calls.length, source.mock.calls.length]).toEqual([0, 0]);
});
