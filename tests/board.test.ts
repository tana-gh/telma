import { afterEach, describe, expect, test, vi } from "vitest";
import { Conflict, type Card, type Change, type Op } from "../examples/board/types.ts";
import { App, cards, Clashes, columns, Draft, Filter, Notice, Pending } from "../examples/board/state.ts";
import {
  ClashOpened,
  ClosePressed,
  Dropped,
  Hovered,
  KeepPressed,
  Lifted,
  Nudged,
  OpenPressed,
  ReloadPressed,
  RetryPressed,
  RevertPressed,
  SavePressed,
  TakeTheirsPressed,
} from "../examples/board/messages.ts";
import { fetchBoard, saveCard, watchChanges } from "../examples/board/api.ts";
import {
  board,
  editing,
  lifted,
  moving,
  openCardColumn,
  saving,
  shownColumns,
  theirVersion,
} from "../examples/board/scenario.ts";
import { bind, createApp, maybe, replace, type Out, type Snapshot } from "../src/index.ts";
import { controlled, reload } from "./helpers.ts";

const card = (id: string, column: Card["column"], order: number, more: Partial<Card> = {}): Card => ({
  id,
  title: `Card ${id}`,
  body: "",
  column,
  order,
  version: 1,
  ...more,
});
const initial = [card("a", "todo", 1), card("b", "todo", 2), card("c", "doing", 1)];

function setup(snapshot?: Snapshot) {
  const load = controlled<void, { cards: Card[]; until: number }>();
  const save = controlled<Op, Card>();
  type Received = { changes: Change[]; until: number };
  const feeds: { since: number; out: Out<Received>; receive: (until: number, ...changes: Change[]) => void }[] = [];
  const services = [
    replace(fetchBoard, load.task),
    replace(saveCard, save.task),
    replace(watchChanges, ({ since }, out) => {
      feeds.push({ since, out, receive: (until, ...changes) => out.next({ changes, until }) });
    }),
  ];
  let id = 0;
  const errors: unknown[] = [];
  const app = createApp({
    root: App,
    scenarios: [board],
    services,
    newId: () => `op${++id}`,
    onError: (e) => errors.push(e),
    ...(snapshot && { snapshot }),
  });
  const layout = () =>
    app
      .ask(columns)
      .map((c) => c.cards.map((x) => x.id).join(""))
      .join("|");
  return { app, load: load.calls, save: save.calls, feeds, layout, errors };
}
async function ready() {
  const all = setup();
  await all.load[0]!.ok({ cards: initial, until: 5 });
  return all;
}
/** The card after the server saved it. */
const saved = ({ card: id, version, patch }: Op): Card => ({
  ...initial.find((c) => c.id === id)!,
  ...patch,
  version: version + 1,
});
const move = (app: ReturnType<typeof setup>["app"], id: string, column: Card["column"], before: string | null) => {
  app.emit(Lifted, id);
  app.emit(Hovered, { column, before });
  app.emit(Dropped);
};

afterEach(() => vi.useRealTimers());

test("loading can be retried after a failure", async () => {
  const { app, load, layout } = setup();
  await load[0]!.fail(new Error());
  app.emit(ReloadPressed);
  await load[1]!.ok({ cards: initial, until: 5 });
  expect(layout()).toBe("ab|c|");
});

test("changes the page first, and saves cards in parallel but each card's changes in order", async () => {
  const { app, save, layout, errors } = await ready();
  expect(layout()).toBe("ab|c|");
  move(app, "a", "doing", "c");
  move(app, "a", "done", null);
  move(app, "b", "doing", null);
  expect(layout()).toBe("|cb|a");
  expect(save.map(({ args }) => args.card)).toEqual(["a", "b"]);
  await save[1]!.ok(saved(save[1]!.args));
  await save[0]!.ok(saved(save[0]!.args));
  expect(save[2]!.args).toMatchObject({ card: "a", version: 2, patch: { column: "done" } });
  expect(layout()).toBe("|cb|a");
  await save[2]!.ok(saved(save[2]!.args));
  expect(app.ask(Pending).ops).toEqual([]);
  expect(layout()).toBe("|cb|a");
  expect(errors).toEqual([]);
});

test("if someone else changed it first, goes back to their version", async () => {
  const { app, save, layout } = await ready();
  move(app, "a", "doing", null);
  move(app, "b", "done", null);
  await save[0]!.fail(new Conflict(card("a", "done", 9, { version: 4 })));
  expect(layout()).toBe("|c|ba");
  expect(app.ask(Notice).text).toContain("was undone");
  expect(save[1]!.args.card).toBe("b");
});

test("if someone else only changed something different, sends it again on top of theirs", async () => {
  const { app, save } = await ready();
  app.emit(OpenPressed, "a");
  app.input(bind(Draft, "body"), "Long text");
  app.emit(SavePressed);
  await save[0]!.fail(new Conflict(card("a", "done", 1, { version: 3 })));
  expect(save[1]!.args).toMatchObject({ version: 3, patch: { body: "Long text" } });
  expect(app.ask(cards)["a"]).toMatchObject({ column: "done", body: "Long text" });
});

test("when text conflicts, keeps mine so that I can choose", async () => {
  const { app, save } = await ready();
  app.emit(OpenPressed, "a");
  app.input(bind(Draft, "title"), "Mine");
  app.emit(SavePressed);
  app.emit(OpenPressed, "a"); // Rewrite it again without waiting for the save
  app.input(bind(Draft, "title"), "Mine 2");
  app.emit(SavePressed);
  const theirs = card("a", "todo", 1, { title: "Theirs", version: 2 });
  await save[0]!.fail(new Conflict(theirs));
  await save[1]!.fail(new Conflict(theirs));
  expect(app.ask(cards)["a"]!.title).toBe("Theirs");
  const { items } = app.ask(Clashes);
  expect(items.map(({ mine }) => mine.title)).toEqual(["Mine", "Mine 2"]);
  app.emit(ClashOpened, items[1]!);
  expect(app.ask(maybe(editing))!.step).toBe("conflicted");
  expect(app.ask(Draft).title).toBe("Mine 2");
  app.emit(KeepPressed);
  app.emit(SavePressed);
  expect(save[2]!.args).toMatchObject({ version: 2, patch: { title: "Mine 2" }, base: { title: "Theirs" } });
  expect(app.ask(Clashes).items).toHaveLength(1);
});

test("if the card was deleted before saving, keeps just the text", async () => {
  const { app, save, layout } = await ready();
  app.emit(OpenPressed, "a");
  app.input(bind(Draft, "body"), "Long text");
  app.emit(SavePressed);
  await save[0]!.fail(new Conflict(null));
  expect(layout()).toBe("b|c|");
  app.emit(ClashOpened, app.ask(Clashes).items[0]!);
  expect(app.ask(maybe(editing))!.step).toBe("gone");
  expect(app.ask(Draft).body).toBe("Long text");
});

describe("when someone else deletes a card, what I wrote is never lost", () => {
  const write = (app: ReturnType<typeof setup>["app"], title: string) => {
    app.emit(OpenPressed, "a");
    app.input(bind(Draft, "title"), title);
    app.emit(SavePressed);
  };
  const kept = (app: ReturnType<typeof setup>["app"]) => ({
    titles: app.ask(Clashes).items.map(({ mine }) => mine.title),
    waiting: app.ask(Pending).ops.length,
    notice: app.ask(Notice).text,
  });

  test("if the news of it arrives before the answer to the save", async () => {
    const { app, save, feeds } = await ready();
    write(app, "Mine");
    feeds[0]!.receive(6, { id: "a", deleted: true });
    await save[0]!.fail(new Conflict(null));
    expect(kept(app)).toEqual({ titles: ["Mine"], waiting: 0, notice: null });
  });

  test("if it was saved twice", async () => {
    const { app, save } = await ready();
    write(app, "Mine");
    write(app, "Mine 2");
    await save[0]!.fail(new Conflict(null));
    await save[1]!.fail(new Conflict(null));
    expect(kept(app)).toEqual({ titles: ["Mine", "Mine 2"], waiting: 0, notice: null });
  });

  test("if saving had failed", async () => {
    const { app, save, feeds } = await ready();
    write(app, "Mine");
    await save[0]!.fail(new Error());
    feeds[0]!.receive(6, { id: "a", deleted: true });
    expect(kept(app)).toEqual({ titles: ["Mine"], waiting: 0, notice: null });
  });

  test("a move alone is dropped with the reason", async () => {
    const { app, save } = await ready();
    move(app, "a", "done", null);
    await save[0]!.fail(new Conflict(null));
    expect(kept(app)).toEqual({ titles: [], waiting: 0, notice: "Someone else deleted the card that you moved" });
  });
});

test("after a failed request, it can be sent again or undone", async () => {
  const { app, save, layout } = await ready();
  move(app, "a", "doing", null);
  move(app, "b", "done", null);
  await save[0]!.fail(new Error());
  await save[1]!.fail(new Error());
  const [a, b] = save.map(({ args }) => args.id) as [string, string];
  expect(app.ask(maybe(saving, a))!.step).toBe("failed");
  expect(layout()).toBe("|ca|b");
  app.emit(RetryPressed, a);
  expect(save[2]!.args.id).toBe(a);
  expect(app.ask(maybe(saving, b))!.step).toBe("failed");
  await save[2]!.fail(new Error());
  app.emit(RevertPressed, a);
  expect(layout()).toBe("a|c|b");
  expect(app.ask(maybe(saving, a))).toBeNull();
});

test("keeps receiving other people's changes, with mine on top", async () => {
  const { app, feeds, layout } = await ready();
  vi.useFakeTimers();
  expect(feeds[0]!.since).toBe(5);
  move(app, "a", "doing", null);
  feeds[0]!.receive(6, card("d", "todo", 0));
  feeds[0]!.receive(7, { id: "b", deleted: true });
  expect(layout()).toBe("d|ca|");
  expect(feeds).toHaveLength(1);
  feeds[0]!.out.fail();
  vi.advanceTimersByTime(2999);
  expect(feeds).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(feeds[1]!.since).toBe(7);
});

test("cards can be moved with the keyboard, and while filtered", async () => {
  const { app, layout } = await ready();
  app.emit(Lifted, "a");
  app.emit(Nudged, "down");
  expect(app.ask(maybe(moving))!.data).toEqual({ id: "a", to: { column: "todo", before: null } });
  app.emit(Nudged, "right");
  app.emit(Nudged, "up");
  app.emit(Dropped);
  expect(layout()).toBe("b|ac|");
  app.input(bind(Filter, "text"), "Card b");
  expect(layout()).toBe("b||");
});

test("stops moving a card if it is deleted meanwhile", async () => {
  const { app, feeds } = await ready();
  app.emit(Lifted, "a");
  feeds[0]!.receive(6, { id: "a", deleted: true });
  expect(app.ask(maybe(moving))!.step).toBe("idle");
});

test("shows a card being moved at its destination, without moving it yet", async () => {
  const { app, layout } = await ready();
  const shown = () =>
    app
      .ask(shownColumns)
      .map((c) => c.cards.map((x) => x.id).join(""))
      .join("|");
  expect(app.ask(lifted)).toBeNull();
  app.emit(Lifted, "a");
  app.emit(Hovered, { column: "doing", before: "c" });
  expect(app.ask(lifted)).toEqual({ id: "a", to: { column: "doing", before: "c" } });
  expect(shown()).toBe("b|ac|");
  expect(layout()).toBe("ab|c|");
  app.emit(Dropped);
  expect(app.ask(lifted)).toBeNull();
  expect(layout()).toBe("b|ac|");
});

test("tells which column the open card is in, and their version only while choosing", async () => {
  const { app, feeds } = await ready();
  expect(app.ask(openCardColumn)).toBe("");
  app.emit(OpenPressed, "a");
  const before = app.ask(openCardColumn);
  expect(before).not.toBe("");
  app.input(bind(Draft, "title"), "Mine");
  expect(app.ask(theirVersion)).toBeNull();
  feeds[0]!.receive(6, card("a", "done", 1, { title: "Theirs", version: 2 }));
  expect(app.ask(theirVersion)).toMatchObject({ title: "Theirs" });
  expect(app.ask(openCardColumn)).not.toBe(before);
  app.emit(KeepPressed);
  expect(app.ask(theirVersion)).toBeNull();
});

test("if someone else rewrites the card during editing, I can choose which to keep", async () => {
  const { app, feeds, save } = await ready();
  app.emit(OpenPressed, "a");
  // If nothing has been written yet, it is reopened with the new contents.
  feeds[0]!.receive(6, card("a", "todo", 1, { title: "Theirs 1", version: 2 }));
  expect(app.ask(Draft).title).toBe("Theirs 1");
  app.input(bind(Draft, "title"), "Mine");
  // A change of column alone doesn't interrupt editing.
  feeds[0]!.receive(7, card("a", "done", 1, { title: "Theirs 1", version: 3 }));
  expect(app.ask(maybe(editing))!.step).toBe("editing");
  feeds[0]!.receive(8, card("a", "done", 1, { title: "Theirs 2", version: 4 }));
  expect(app.ask(maybe(editing))).toMatchObject({ step: "conflicted", data: { theirs: { title: "Theirs 2" } } });
  app.emit(KeepPressed);
  expect(app.ask(Draft).title).toBe("Mine");
  app.emit(SavePressed);
  expect(save[0]!.args).toMatchObject({ version: 4, patch: { title: "Mine" } });
  expect(app.ask(cards)["a"]!.title).toBe("Mine");
});

test("using their version replaces the draft too", async () => {
  const { app, feeds } = await ready();
  app.emit(OpenPressed, "a");
  app.input(bind(Draft, "title"), "Mine");
  feeds[0]!.receive(6, card("a", "todo", 1, { title: "Theirs", version: 2 }));
  app.emit(TakeTheirsPressed);
  expect(app.ask(Draft).title).toBe("Theirs");
  app.input(bind(Draft, "title"), "Mine");
  app.emit(ClosePressed);
  expect(app.ask(maybe(editing))!.step).toBe("confirming");
});

test("restoring in the middle of a save sends the same change again", async () => {
  const first = await ready();
  move(first.app, "a", "doing", null);
  const second = setup(reload(first.app.snapshot()));
  expect(second.layout()).toBe("b|ca|");
  expect(second.save[0]!.args).toEqual(first.save[0]!.args);
  expect(second.feeds[0]!.since).toBe(5);
});
