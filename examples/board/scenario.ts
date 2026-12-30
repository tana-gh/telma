// Scenarios: what to wait for, and which step to go to when it happens.
import {
  call,
  callEach,
  editable,
  elapsed,
  end,
  listen,
  maybe,
  own,
  query,
  run,
  scenario,
  when,
  type Context,
  type End,
  type Moved,
  type SendContext,
  type Start,
} from "telmajs";
import { COLUMNS, Saved, Filter, App, Draft, cards, nextOps, inColumn, columns } from "./state.ts";
import {
  Load,
  Merge,
  Advance,
  Enqueue,
  Confirm,
  Revert,
  Rebase,
  AddClash,
  RemoveClash,
  Notify,
  NoticeClosed,
  ReloadPressed,
  RetryPressed,
  RevertPressed,
  type Target,
  Lifted,
  Hovered,
  Nudged,
  Dropped,
  LiftCancelled,
  OpenPressed,
  ClashOpened,
  ClosePressed,
  SavePressed,
  DiscardPressed,
  KeepPressed,
  TakeTheirsPressed,
} from "./messages.ts";
import { fetchBoard, saveCard, watchChanges } from "./api.ts";
import { Conflict, type Card, type ColumnId, type Op, type Patch } from "./types.ts";

// ==== Scenario: saving one of my changes ====

/** Whether someone else changed the same thing. Differences in order alone don't get in the way of a move, so they are ignored. */
const overlaps = ({ patch, base }: Op, current: Card) =>
  (["title", "body", "column"] as const).some((key) => key in patch && current[key] !== base[key]);

/** When a save lost to someone else's change. Text I wrote is always kept somewhere. */
function settle($: SendContext<Saving>, op: Op, theirs: Card | null): Moved {
  if (theirs && !overlaps(op, theirs)) {
    return $.send(Merge, [theirs])
      .send(Rebase, { op, version: theirs.version })
      .to("sending", { op: { ...op, version: theirs.version } });
  }
  const reverted = $.send(Merge, [theirs ?? { id: op.card, deleted: true }]).send(Revert, op);
  const hasText = "title" in op.patch || "body" in op.patch;
  if (hasText) {
    const mine = { ...(theirs ?? op.base), ...op.patch };
    return reverted.send(AddClash, { id: op.id, mine, theirs }).to("done");
  }
  const reason = theirs ? "moved the card first, so your move was undone" : "deleted the card that you moved";
  return reverted.send(Notify, `Someone else ${reason}`).to("done");
}

type Saving = { sending: Start<{ op: Op }>; failed: { op: Op }; done: End };

export const saving = scenario<Saving>("saving", App, "sending", {
  sending: ({ op }) => [
    run(saveCard, op, {
      ok: ($, card) => $.send(Merge, [card]).send(Confirm, { op, version: card.version }).to("done"),
      fail: ($, error) => (error instanceof Conflict ? settle($, op, error.current) : $.to("failed", { op })),
      onRestore: "rerun",
    }),
  ],
  failed: ({ op }) => [
    when(RetryPressed).do(($, id) => (id === op.id ? $.to("sending", { op }) : $.stay())),
    when(RevertPressed).do(($, id) =>
      id === op.id
        ? $.trySend(Revert, op)
            .to("done")
            .locked(($) => $.stay())
        : $.stay(),
    ),
    // The buttons above disappear with the card, so don't leave the change waiting for them.
    when(Saved, (saved) => !(op.card in saved.cards)).do(($) => settle($, op, null)),
  ],
  done: end,
});

// ==== Scenario: receiving other people's changes ====

type Feed = { listening: {}; waiting: {} };

export const feed = scenario<Feed>("feed", App, "listening", {
  listening: () => [
    listen(watchChanges, (ask) => ({ since: ask(Saved).until }), {
      next: ($, { changes, until }) => $.send(Merge, changes).send(Advance, until).stay(),
      fail: ($) => $.to("waiting"),
    }),
  ],
  waiting: () => [when(elapsed(3000)).do(($) => $.to("listening"))],
});

// ==== Scenario: moving a card ====

type Moving = { idle: {}; lifted: { id: string; to: Target } };

/** Describes the current place as a target. Cards hidden by the filter don't count. */
function placeOf($: Context<{}>, id: string, column: ColumnId): Target {
  const list = $.ask(columns).find((c) => c.id === column)!.cards;
  return { column, before: list[list.findIndex((card) => card.id === id) + 1]?.id ?? null };
}

function orderAt(all: Record<string, Card>, id: string, { column, before }: Target): number {
  const list = inColumn(all, column).filter((card) => card.id !== id);
  const found = list.findIndex((card) => card.id === before);
  const index = found < 0 ? list.length : found;
  const previous = list[index - 1]?.order;
  const next = list[index]?.order;
  if (previous === undefined) return next === undefined ? 0 : next - 1;
  return next === undefined ? previous + 1 : (previous + next) / 2;
}

/** Moving with the keyboard, among the cards that are visible. */
function nudged($: Context<{}>, id: string, { column, before }: Target, to: "up" | "down" | "left" | "right"): Target {
  const all = $.ask(columns).map((c) => ({ ...c, cards: c.cards.filter((card) => card.id !== id) }));
  const at = all.findIndex((c) => c.id === column);
  const found = all[at]!.cards.findIndex((card) => card.id === before);
  const row = found < 0 ? all[at]!.cards.length : found;
  const nextColumn = all[at + (to === "right" ? 1 : to === "left" ? -1 : 0)] ?? all[at]!;
  const nextRow = Math.max(0, row + (to === "down" ? 1 : to === "up" ? -1 : 0));
  return { column: nextColumn.id, before: nextColumn.cards[nextRow]?.id ?? null };
}

/** Adds a change to the end of the queue to send. */
function opOf($: Context<{}>, card: Card, patch: Patch): Op {
  return { id: $.newId(), card: card.id, version: $.ask(Saved).cards[card.id]?.version ?? 0, patch, base: card };
}

export const moving = scenario<Moving>("moving", App, "idle", {
  idle: () => [
    when(Lifted).do(($, id) => {
      const card = $.ask(cards)[id];
      return card ? $.to("lifted", { id, to: placeOf($, id, card.column) }) : $.stay();
    }),
  ],
  lifted: ({ id, to }) => [
    when(Hovered).do(($, next) => $.to("lifted", { id, to: next })),
    when(Nudged).do(($, direction) => $.to("lifted", { id, to: nudged($, id, to, direction) })),
    when(LiftCancelled).do(($) => $.to("idle")),
    when(Dropped).do(($) => {
      const all = $.ask(cards);
      const from = placeOf($, id, all[id]!.column);
      if (to.before === id || (from.column === to.column && from.before === to.before)) return $.to("idle");
      return $.trySend(Enqueue, opOf($, all[id]!, { column: to.column, order: orderAt(all, id, to) }))
        .to("idle")
        .locked(($) => $.stay());
    }),
    // Someone else deleted it while it was being moved.
    when(cards, (all) => !(id in all)).do(($) => $.to("idle")),
  ],
});

/** The card being moved, and where it would go. null if none is. */
export const lifted = query(App, (_, ask) => {
  const position = ask(maybe(moving));
  return position?.step === "lifted" ? position.data : null;
});

/** The columns to show. While a card is being moved, it is shown at its destination. */
export const shownColumns = query(App, (_, ask) => {
  const move = ask(lifted);
  if (!move) return ask(columns);
  const { id, to } = move;
  const card = ask(cards)[id];
  return ask(columns).map((column) => {
    const list = column.cards.filter((other) => other.id !== id);
    if (card && column.id === to.column) {
      const at = list.findIndex((other) => other.id === to.before);
      list.splice(at < 0 ? list.length : at, 0, card);
    }
    return { ...column, cards: list };
  });
});

// ==== Scenario: editing the details ====

/** draft is what the draft starts with. seen is the latest version the user knows about. */
type Open = { draft: { key: string; title: string; body: string }; seen: Card };
type Editing = {
  closed: {};
  editing: Open;
  confirming: Open;
  conflicted: Open & { theirs: Card };
  gone: Open;
};

const sameText = (a: Pick<Card, "title" | "body">, b: Pick<Card, "title" | "body">) =>
  a.title === b.title && a.body === b.body;
/** Opens a card. The draft is always created anew. */
const openOf = ($: Context<{}>, seen: Card, { title, body } = seen): Open => ({
  draft: { key: $.newId(), title, body },
  seen,
});
/** Whether the text differs from what the user knows. Moving between columns doesn't get in the way of editing, so it is ignored. */
const isChanged = (all: Record<string, Card>, { id, ...known }: Card) => {
  const now = all[id];
  return now !== undefined && !sameText(now, known);
};

export const editing = scenario<Editing>("editing", App, "closed", ({ during }) => ({
  closed: () => [
    when(OpenPressed).do(($, id) => {
      const card = $.ask(cards)[id];
      return card ? $.to("editing", openOf($, card)) : $.stay();
    }),
    when(ClashOpened).do(($, { id, mine, theirs }) => {
      const open = openOf($, mine);
      return theirs
        ? $.trySend(RemoveClash, id)
            .to("conflicted", { ...open, theirs })
            .locked(($) => $.stay())
        : $.trySend(RemoveClash, id)
            .to("gone", open)
            .locked(($) => $.stay());
    }),
  ],

  ...during(({ draft: { key, title, body } }) => [own(Draft, { title, body }, { key })], {
    editing: ({ draft, seen }) => [
      editable(Draft),
      when(cards, (all) => !(seen.id in all)).do(($) => $.to("gone", { draft, seen })),
      when(cards, (all) => isChanged(all, seen)).do(($, all) => {
        const theirs = all[seen.id]!;
        return sameText($.ask(Draft), seen)
          ? $.to("editing", openOf($, theirs))
          : $.to("conflicted", { draft, seen, theirs });
      }),
      when(SavePressed).do(($) => {
        const { title, body } = $.ask(Draft);
        const patch = {
          ...(title !== seen.title && { title }),
          ...(body !== seen.body && { body }),
        };
        if (Object.keys(patch).length === 0) return $.to("closed");
        return $.trySend(Enqueue, opOf($, seen, patch))
          .to("closed")
          .locked(($) => $.stay());
      }),
      when(ClosePressed).do(($) =>
        sameText($.ask(Draft), seen) ? $.to("closed") : $.to("confirming", { draft, seen }),
      ),
    ],
    confirming: (open) => [
      when(DiscardPressed).do(($) => $.to("closed")),
      when(KeepPressed).do(($) => $.to("editing", open)),
    ],
    conflicted: ({ draft, seen, theirs }) => [
      when(cards, (all) => !(seen.id in all)).do(($) => $.to("gone", { draft, seen })),
      when(cards, (all) => isChanged(all, theirs)).do(($, all) =>
        $.to("conflicted", { draft, seen, theirs: all[seen.id]! }),
      ),
      when(KeepPressed).do(($) => $.to("editing", { draft, seen: theirs })),
      when(TakeTheirsPressed).do(($) => $.to("editing", openOf($, theirs))),
    ],
    // Keep the draft until it is closed, so that what was written can be copied.
    gone: () => [when(ClosePressed).do(($) => $.to("closed"))],
  }),
}));

/** Someone else's version of the open card, while the user has to choose between the two. */
export const theirVersion = query(App, (_, ask) => {
  const position = ask(maybe(editing));
  return position?.step === "conflicted" ? position.data.theirs : null;
});

/** The name of the column that the open card is in. */
export const openCardColumn = query(App, (_, ask) => {
  const position = ask(maybe(editing));
  if (!position || position.step === "closed") return "";
  const id = ask(cards)[position.data.seen.id]?.column;
  return COLUMNS.find((column) => column.id === id)?.name ?? "";
});

// ==== Scenario: the whole board ====

type Board = { loading: {}; failed: {}; ready: {} };

export const board = scenario<Board>("board", App, "loading", {
  loading: () => [
    run(fetchBoard, undefined, {
      ok: ($, loaded) => $.send(Load, loaded).to("ready"),
      fail: ($) => $.to("failed"),
      onRestore: "rerun",
    }),
  ],
  failed: () => [when(ReloadPressed).do(($) => $.to("loading"))],
  // Once loaded, receiving, moving, editing and saving each change all run in parallel.
  ready: () => [
    callEach(saving, nextOps, { key: (op) => op.id, input: (op) => ({ op }) }),
    call(feed, {}),
    call(moving, {}),
    call(editing, {}),
    editable(Filter),
    when(NoticeClosed).do(($) => $.sendOrSkip(Notify, null)),
  ],
});
