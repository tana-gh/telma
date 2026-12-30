import { afterEach, expect, expectTypeOf, test, vi } from "vitest";
import {
  command,
  createApp,
  elapsed,
  end,
  event,
  listen,
  query,
  reached,
  run,
  scenario,
  secret,
  store,
  when,
  type End,
  type Snapshot,
} from "telmajs";
import { text, rendered, template } from "telmajs/dom/internal";
import type { Head } from "telmajs/head";
import { createServerApp, type ServerPage } from "telmajs/server";
import { controlled } from "./helpers.ts";

const Data = store("data", { state: { text: "", token: secret("s3cret") } });
const Set = command("Set", Data, (s, value: string) => {
  s.text = value;
});
const Open = event<string>("Open");
type Page = { idle: {}; loading: { id: string }; shown: {}; failed: {} };

function setup() {
  const load = controlled<string, string>();
  const page = scenario<Page>("page", Data, "idle", {
    idle: () => [when(Open).do(($, id) => $.to("loading", { id }))],
    loading: ({ id }) => [
      run(load.task, id, {
        ok: ($, value) => $.send(Set, value).to("shown"),
        fail: ($) => $.to("failed"),
        onRestore: "rerun",
      }),
    ],
    shown: () => [],
    failed: () => [],
  });
  return { load, page, options: { root: Data, scenarios: [page] } };
}

const textTemplate = template("<p> </p>");
const TextView = rendered((scope) => {
  const root = textTemplate();
  text(scope, root.firstChild!, (ask) => ask(Data).text);
  return root;
});
const stateOf = ({ state }: Pick<ServerPage, "state">): Snapshot =>
  JSON.parse(state.replace(/^<script[^>]*>|<\/script>$/g, ""));

afterEach(() => vi.useRealTimers());

test("waits for the scenario, and sends the HTML and the state", async () => {
  const { load, page, options } = setup();
  const app = createServerApp(options);
  app.emit(Open, "a");
  const waiting = app.until(page, ({ step }) => step !== "loading", { timeout: 1000 });
  await load.calls[0]!.ok("Hello");
  expect(await waiting).toBe(true);
  expect(await app.until(page, ({ step }) => step === "shown", { timeout: 1000 })).toBe(true);
  const sent = app.finish(TextView);
  expect(sent.html).toBe("<p>Hello</p>");
  const browser = createApp({ ...options, snapshot: stateOf(sent) });
  expect([browser.ask(page).step, browser.ask(Data).text]).toEqual(["shown", "Hello"]);
  expect(load.calls).toHaveLength(1);
});

test("if time runs out, the browser carries on from where the server stopped", async () => {
  const { load, page, options } = setup();
  const app = createServerApp(options);
  app.emit(Open, "a");
  expect(await app.until(page, ({ step }) => step !== "loading", { timeout: 5 })).toBe(false);
  const sent = app.finish(TextView);
  expect(load.calls[0]!.signal.aborted).toBe(true);
  const browser = createApp({ ...options, snapshot: stateOf(sent) });
  await load.calls[1]!.ok("Late");
  await vi.waitFor(() => expect(browser.ask(Data).text).toBe("Late"));
});

test("text and state can't break out of the HTML, and secret values aren't sent", () => {
  const app = createServerApp({ root: Data });
  app.trySend(Set, '</script><!--<b>&"');
  const { html, state } = app.finish(TextView);
  expect(html).toBe("<p>&lt;/script>&lt;!--&lt;b>&amp;&quot;</p>");
  expect(state.match(/</g)).toHaveLength(2); // Only those of the <script> element itself
  expect(stateOf({ state }).stores).toEqual({ data: { text: '</script><!--<b>&"', token: { $secret: true } } });
});

test("the tags for <head> are made from the state, and only if asked for", () => {
  const head = query(Data, (s): Head => ({
    title: `</title>${s.text}`,
    meta: [
      { name: "description", content: `"${s.text}"` },
      { property: "og:title", content: "x" },
    ],
    link: [{ rel: "canonical", href: "/?a=1&b=2", media: undefined }],
  }));
  const app = createServerApp({ root: Data });
  app.trySend(Set, "<b>");
  expect(app.finish(TextView, { head }).head).toBe(
    "<title>&lt;/title>&lt;b></title>" +
      '<meta name="description" content="&quot;&lt;b>&quot;" data-telma><meta property="og:title" content="x" data-telma>' +
      '<link rel="canonical" href="/?a=1&amp;b=2" data-telma>',
  );
  void (() => {
    // @ts-expect-error head wasn't passed
    void app.finish(TextView).head;
    // @ts-expect-error title is required
    query(Data, (): Head => ({ meta: [] }));
    // @ts-expect-error A misspelled attribute
    query(Data, (): Head => ({ title: "", meta: [{ nmae: "description", content: "" }] }));
  });
});

test("apps for different requests don't mix, and can't be used once finished", () => {
  const { options } = setup();
  const [a, b] = [createServerApp(options), createServerApp(options)];
  a.trySend(Set, "a");
  b.trySend(Set, "b");
  expect([a.finish(TextView).html, b.finish(TextView).html]).toEqual(["<p>a</p>", "<p>b</p>"]);
  expect(() => a.emit(Open, "x")).toThrow();
});

test("the app ends even if building the view fails, and the next request isn't affected", () => {
  const { load, options } = setup();
  const app = createServerApp(options);
  app.emit(Open, "a");
  const Broken = rendered(() => {
    throw new Error("broken");
  });
  expect(() => app.finish(Broken)).toThrow("broken");
  expect(load.calls[0]!.signal.aborted).toBe(true);
  expect(createServerApp(options).finish(TextView).html).toBe("<p></p>");
});

test("listen isn't connected and conditions on time never hold, but other conditions work", async () => {
  vi.useFakeTimers();
  const connect = vi.fn(() => () => {});
  const long = query(Data, (s) => s.text.length > 3);
  const live = scenario<{ on: {}; timed: End; long: End }>("live", Data, "on", {
    on: () => [
      listen(connect, () => ({}), { next: ($) => $.stay(), fail: ($) => $.to("timed") }),
      when(elapsed(0)).do(($) => $.to("timed")),
      when(reached(0)).do(($) => $.to("timed")),
      when(long, (value) => value).do(($) => $.to("long")),
    ],
    timed: end,
    long: end,
  });
  const app = createServerApp({ root: Data, scenarios: [live] });
  await vi.advanceTimersByTimeAsync(1000);
  app.trySend(Set, "a");
  expect([app.ask(live).step, connect.mock.calls.length]).toEqual(["on", 0]);
  app.trySend(Set, "long");
  expect(app.ask(live).step).toBe("long");
});

test("an error in test of until is passed to the caller", async () => {
  const app = createServerApp({ root: Data });
  const waiting = app.until(
    Data,
    ({ text }) => {
      if (text) throw new Error("mistake");
      return false;
    },
    { timeout: 1000 },
  );
  app.trySend(Set, "a");
  await expect(waiting).rejects.toThrow("mistake");
});

test("mistakes are type errors", () => {
  const { page, options } = setup();
  const app = createServerApp(options);
  void (() => expectTypeOf(app.finish(TextView)).toEqualTypeOf<ServerPage>());
  void (() => {
    // @ts-expect-error A step that doesn't exist
    void app.until(page, ({ step }) => step !== "loadin", { timeout: 1 });
    // @ts-expect-error timeout is required
    void app.until(page, ({ step }) => step !== "loading");
    // @ts-expect-error Things for the browser aren't available
    void app.history;
  });
});

test("until ends right away if the state can't be read or the app ends", async () => {
  const onError = vi.fn();
  const app = createServerApp({ root: Data, onError });
  const broken = query(Data, ({ text }) => {
    if (text) throw new Error("unreadable");
    return 0;
  });
  const reading = app.until(broken, (n) => n === 1, { timeout: 60_000 });
  const waiting = app.until(Data, () => false, { timeout: 60_000 });
  app.trySend(Set, "a");
  await expect(reading).rejects.toThrow("unreadable");
  expect(onError).not.toHaveBeenCalled();
  app.dispose();
  expect(await waiting).toBe(false);
});
