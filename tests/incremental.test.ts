// After a change, only what it may affect is worked out again. These check that nothing is left out of date.
import { expect, test } from "vitest";
import {
  at,
  bind,
  call,
  callEach,
  command,
  createApp,
  editable,
  end,
  event,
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
  type End,
  type Start,
} from "../src/index.ts";
import { randomFrom, reload } from "./helpers.ts";

const IDS = ["a", "b", "c", "d"];
const List = store("list", { state: { ids: ["a"] as string[], log: [] as string[] } });
const Side = store("side", { state: { n: 0 } });
const Root = store("root", { children: [List, Side] });
const Form = store("form", { state: { text: "" } });
const Draft = storeEach("draft", { state: { text: "" } });
const SetIds = command("SetIds", List, (s, ids: string[]) => void (s.ids = ids));
const Log = command("Log", List, (s, text: string) => void s.log.push(text));
const Count = command("Count", Side, (s) => void s.n++);
const ClearDraft = command("ClearDraft", Draft, (s) => void (s.text = ""));
const Next = event<string>("Next");
const Say = event("Say");
const Hold = event("Hold");
const Fill = event("Fill");

/** Shared by two callers, so where it runs changes. */
const helper = scenario<{ on: Start<{ by: string }>; done: End }>("helper", Root, "on", {
  on: ({ by }) => [
    when(Say).do(($) => $.sendOrSkip(Log, `helper ${by}`)),
    when(Next).do(($, id) => (id === by ? $.to("done") : $.stay())),
  ],
  done: end,
});
type Row = { closed: Start<{ id: string }>; open: { id: string }; held: { id: string }; asking: { id: string } };
const row = scenario<Row>("row", Root, "closed", ({ during }) => ({
  closed: ({ id }) => [
    when(Say).do(($) => $.sendOrSkip(Log, id)),
    when(Next).do(($, to) => (to === id ? $.to("open", { id }) : $.stay())),
  ],
  ...during(({ id }) => [own(at(Draft, id), { text: id })], {
    open: ({ id }) => [
      editable(at(Draft, id)),
      when(Say).do(($) => $.sendOrSkip(at(ClearDraft, id))),
      when(Next).do(($, to) => (to === id ? $.to("held", { id }) : $.stay())),
    ],
    held: ({ id }) => [
      lock(at(Draft, id)),
      when(Next).do(($, to) => (to === id ? $.to(id === "a" ? "asking" : "closed", { id }) : $.stay())),
    ],
  }),
  asking: ({ id }) => [call(helper, { by: id }, { done: ($) => $.to("closed", { id }) })],
}));
const rows = scenario<{ on: {}; off: {} }>("rows", Root, "on", {
  on: () => [
    callEach(
      row,
      query(List, (s) => s.ids),
      { key: (id) => id, input: (id) => ({ id }) },
    ),
    when(Fill).do(($) => $.to("off")),
  ],
  off: () => [when(Fill).do(($) => $.to("on"))],
});
const holder = scenario<{ idle: {}; holding: {} }>("holder", Root, "idle", {
  idle: () => [when(Hold).do(($) => $.to("holding"))],
  holding: () => [lock(List), when(Hold).do(($) => $.to("idle"))],
});
const filler = scenario<{ empty: {}; filling: {}; helped: {} }>("filler", Root, "empty", {
  empty: () => [when(Fill).do(($) => $.to("filling"))],
  filling: () => [own(Form), editable(Form), editable(Side), when(Fill).do(($) => $.to("helped"))],
  helped: () => [
    call(helper, { by: "z" }, { done: ($) => $.to("empty") }),
    when(unlocked(List)).do(($) => $.send(Count).to("empty")),
  ],
});

const texts = query(Root, (_, ask) => IDS.map((id) => ask(maybe(at(Draft, id)))?.text ?? null));
const busy = query(Root, (_, ask) =>
  IDS.filter((id) => ask(maybe(row, id))?.step === "held" && ask(isLocked(at(Draft, id)))),
);
/** Everything that is worked out from where the scenarios are. */
const SOURCES = [
  texts,
  busy,
  maybe(Form),
  isLocked(List),
  isEditable(Side),
  isEditable(List),
  rows,
  holder,
  filler,
  Side,
  ...IDS.flatMap((id) => [maybe(row, id), maybe(at(Draft, id)), isLocked(at(Draft, id)), isEditable(at(Draft, id))]),
];

test("an app that has been running gives the same results as one started from its saved state", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 20; seed++) {
    const pick = randomFrom(seed * 7919);
    const errors: unknown[] = [];
    const start = (snapshot?: AppOptions["snapshot"]) =>
      createApp({
        root: Root,
        scenarios: [rows, holder, filler],
        onError: (e) => errors.push(e),
        historyLimit: 30,
        ...(snapshot && { snapshot }),
      });
    const app = start();
    const heard: unknown[] = [];
    SOURCES.forEach((source, i) =>
      app.watch(
        (ask) => ask<unknown>(source),
        (value) => (heard[i] = value),
      ),
    );

    for (let i = 0; i < 60; i++) {
      const id = IDS[pick(IDS.length)]!;
      const isDrafting = app.ask(maybe(at(Draft, id))) !== null;
      const ids = IDS.filter(() => pick(4) > 0).sort(() => pick(3) - 1);
      const name = (["ids", "next", "next", "next", "say", "hold", "fill", "input", "count"] as const)[pick(9)]!;
      const act = (target: typeof app) => {
        if (name === "ids") target.trySend(SetIds, ids).locked(() => {});
        else if (name === "next") target.emit(Next, id);
        else if (name === "say") target.emit(Say);
        else if (name === "hold") target.emit(Hold);
        else if (name === "fill") target.emit(Fill);
        // For input to what isn't there, only an app that has placed it before knows that it isn't a mistake.
        else if (name === "input") {
          if (isDrafting) target.input(bind(at(Draft, id), "text"), `${i}`);
        } else target.trySend(Count);
      };
      const fresh = start(reload(app.snapshot()));
      const where = `seed ${seed}, step ${i}: ${name} ${id}`;
      act(app);
      act(fresh);
      expect(app.snapshot(), where).toEqual(fresh.snapshot());
      const expected = SOURCES.map((source) => fresh.ask<unknown>(source));
      expect(
        SOURCES.map((source) => app.ask<unknown>(source)),
        where,
      ).toEqual(expected);
      expect(heard, where).toEqual(expected);
      fresh.dispose();
      for (const step of Object.values(app.snapshot().scenarios)) seen.add(step.step);

      if (i % 20 === 19) {
        // The same goes for showing the past, and for going on from there.
        const { seq, snapshot } = app.history[pick(app.history.length)]!;
        app.travel(seq);
        const past = start(reload(snapshot));
        // Some points lie between commits that follow one another. The new app has already gone on, so look at where it began.
        past.travel(past.history[0]!.seq);
        expect(heard, `${where}, showing #${seq}`).toEqual(SOURCES.map((source) => past.ask<unknown>(source)));
        past.dispose();
        if (pick(2)) app.resumeHere();
        else app.returnToLive();
      }
    }
    expect(errors).toEqual([]);
    app.dispose();
  }
  expect([...seen].sort()).toEqual([
    "asking",
    "closed",
    "empty",
    "filling",
    "held",
    "helped",
    "holding",
    "idle",
    "off",
    "on",
    "open",
  ]);
});
