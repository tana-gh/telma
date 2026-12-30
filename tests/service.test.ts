import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import {
  createApp,
  end,
  event,
  formatHistory,
  listen,
  replace,
  run,
  scenario,
  secret,
  service,
  store,
  when,
  command,
  type End,
  type Out,
  type Replacement,
  type Secret,
  type Service,
  type Task,
} from "../src/index.ts";
import { createServerApp } from "../src/server.ts";
import { rendered, template } from "../src/dom/internal.ts";
import { flush, reload } from "./helpers.ts";

const Log = store("log", { state: { items: [] as string[] } });
const App = store("app", { children: [Log] });
const Add = command("Add", Log, (s, text: string) => void s.items.push(text));
const Start = event("Start");
/** The page isn't what is tested here. */
const NoView = rendered(() => template("<p></p>")());
let real = 0;
const greet = service("greet", async (name: string, _signal: AbortSignal) => {
  real++;
  return `real ${name}`;
});
const ticks = service("ticks", (from: number, out: Out<number>) => {
  real++;
  out.next(from);
});

type S = { idle: {}; asking: { name: string }; hearing: {}; done: End };
const talk = scenario<S>("talk", App, "idle", {
  idle: () => [when(Start).do(($) => $.to("asking", { name: "a" }))],
  asking: ({ name }) => [
    run(greet, name, {
      ok: ($, text) => {
        expectTypeOf(text).toEqualTypeOf<string>();
        return $.send(Add, text).to("hearing");
      },
      fail: ($, e) => $.send(Add, String(e)).to("idle"),
      onRestore: "rerun",
    }),
  ],
  hearing: () => [
    listen(ticks, () => 5, {
      next: ($, n) => {
        expectTypeOf(n).toEqualTypeOf<number>();
        return $.send(Add, `tick ${n}`).stay();
      },
      fail: ($) => $.to("idle"),
    }),
  ],
  done: end,
});

test("uses the real one by default, and only the app given another uses that", async () => {
  real = 0;
  const plain = createApp({ root: App, scenarios: [talk] });
  const fake = createApp({
    root: App,
    scenarios: [talk],
    services: [
      replace(greet, async (name) => `fake ${name}`),
      replace(ticks, (from, out) => {
        out.next(from + 1);
        return () => {};
      }),
    ],
  });
  for (const app of [plain, fake]) app.emit(Start);
  await flush();
  expect(plain.ask(Log).items).toEqual(["real a", "tick 5"]);
  expect(fake.ask(Log).items).toEqual(["fake a", "tick 6"]);
  expect(real).toBe(2);
  expect(formatHistory(fake.history)).toContain("ok greet");
  expect(formatHistory(fake.history)).toContain("next ticks");
});

test("a replacement that fails, also before returning a promise, goes to fail", async () => {
  const app = createApp({
    root: App,
    scenarios: [talk],
    services: [
      replace(greet, () => {
        throw new Error("no");
      }),
    ],
  });
  app.emit(Start);
  await flush();
  expect(app.ask(Log).items).toEqual(["Error: no"]);
});

test("restoring and resuming use the replacement of the app they happen in", async () => {
  const before = createApp({ root: App, scenarios: [talk], services: [replace(greet, () => new Promise(() => {}))] });
  before.emit(Start);
  const after = createApp({
    root: App,
    scenarios: [talk],
    snapshot: reload(before.snapshot()),
    services: [replace(greet, async () => "again")],
  });
  await flush();
  expect(after.ask(Log).items[0]).toBe("again");
});

test("on the server, each request can use its own", async () => {
  const pages = await Promise.all(
    ["x", "y"].map(async (user) => {
      const app = createServerApp({ root: App, scenarios: [talk], services: [replace(greet, async () => user)] });
      app.emit(Start);
      await app.until(Log, ({ items }) => items.length > 0, { timeout: 100 });
      const { items } = app.ask(Log);
      app.dispose();
      return items;
    }),
  );
  expect(pages).toEqual([["x"], ["y"]]);
});

test("replacing the same one twice is an error", () => {
  const services = [replace(greet, async () => ""), replace(greet, async () => "")];
  expect(() => createApp({ root: App, services })).toThrow('Service "greet" is replaced twice');
});

describe("on the server, services that aren't replaced", () => {
  type Loading = { loading: {}; ready: { text: string } };
  const load = (task: Service<Task<void, string>> | Task<void, string>) =>
    scenario<Loading>("load", App, "loading", {
      loading: () => [
        run(task, undefined, {
          ok: ($, text) => $.to("ready", { text }),
          fail: ($) => $.to("ready", { text: "failed" }),
          onRestore: "rerun",
        }),
      ],
      ready: () => [],
    });
  /** Runs it on the server for a while, and returns its position there and the snapshot to send. */
  async function serve(loading: ReturnType<typeof load>, services: Replacement[] = []) {
    const server = createServerApp({ root: App, scenarios: [loading], services });
    await flush();
    const position = server.ask(loading);
    const { state } = server.finish(NoView);
    return { position, snapshot: JSON.parse(/>(.*)</.exec(state)![1]!) };
  }
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  afterEach(() => void warn.mockClear());

  test("don't start, and the browser runs the real one", async () => {
    const task = vi.fn(async () => "real");
    const loading = load(service("fetchText", task));
    const { position, snapshot } = await serve(loading);
    expect(position.step).toBe("loading");
    expect(task).not.toHaveBeenCalled();

    const app = createApp({ root: App, scenarios: [loading], snapshot });
    await flush();
    expect(app.ask(loading)).toEqual({ step: "ready", data: { text: "real" } });
    expect(task).toHaveBeenCalledTimes(1);
  });

  test("are warned about once, by name", async () => {
    const loading = load(service("fetchText", async () => ""));
    await serve(loading);
    await serve(loading);
    expect(warn.mock.calls).toEqual([[expect.stringContaining('The service "fetchText" doesn\'t run on the server')]]);
  });

  test.each([
    ["production", 0],
    ["development", 1],
  ])("without Vite, are warned about according to NODE_ENV: %s", async (env, times) => {
    vi.doMock("../src/env.ts", () => ({ IS_DEV: false, IS_PROD: false, IS_TEST: false }));
    vi.stubEnv("NODE_ENV", env);
    vi.resetModules();
    try {
      const { createServerApp } = await import("../src/server.ts");
      createServerApp({ root: App, scenarios: [load(service("fetchText", async () => ""))] }).dispose();
      expect(warn).toHaveBeenCalledTimes(times);
    } finally {
      vi.doUnmock("../src/env.ts");
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  test("run with onServer: run, and are left without a warning with skip", async () => {
    const own = async () => "real";
    expect((await serve(load(service("a", own, { onServer: "run" })))).position.step).toBe("ready");
    expect((await serve(load(service("b", own, { onServer: "skip" })))).position.step).toBe("loading");
    expect(warn).not.toHaveBeenCalled();
  });

  test("a replacement runs even with skip, and so does a plain function", async () => {
    const skipped = service("c", async () => "real", { onServer: "skip" });
    const { position } = await serve(load(skipped), [replace(skipped, async () => "given")]);
    expect(position).toEqual({ step: "ready", data: { text: "given" } });
    expect((await serve(load(async () => "plain"))).position).toEqual({ step: "ready", data: { text: "plain" } });
    expect(warn).not.toHaveBeenCalled();
  });
});

// Type checks. Not run; verified by typecheck.
export function types() {
  const login = service("login", async (_: { password: Secret<string> }) => 1);
  const handlers = { ok: ($: any) => $.to("x"), fail: ($: any) => $.to("x") };
  // @ts-expect-error With a secret in the arguments, running again can't be chosen
  run(login, { password: secret("") }, { ...handlers, onRestore: "rerun" });
  // @ts-expect-error Can't be called
  run((name: string) => greet(name), "", { ...handlers, onRestore: "rerun" });
  // @ts-expect-error Wrong arguments
  run(greet, 1, { ...handlers, onRestore: "rerun" });
  // @ts-expect-error For listen
  run(ticks, 1, { ...handlers, onRestore: "rerun" });
  // @ts-expect-error For run
  listen(greet, () => "", { next: ($: any) => $.stay(), fail: ($: any) => $.to("x") });
  const plain = async () => 1;
  // @ts-expect-error Not a service
  replace(plain, plain);
  // @ts-expect-error Wrong result
  replace(greet, async () => 1);
  // @ts-expect-error Wrong arguments
  replace(greet, async (n: number) => `${n}`);
  // @ts-expect-error Not a promise
  replace(greet, () => "");
  // @ts-expect-error Wrong kind of value
  replace(ticks, (_, out) => out.next("a"));
  // @ts-expect-error listen never connects on the server
  service("ticks", (_: number, out: Out<number>) => out.next(1), { onServer: "run" });
  // @ts-expect-error Must be made with replace
  createApp({ root: App, services: [greet] });
}
