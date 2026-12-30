// State: the values the app holds.
import { query, store } from "telmajs";
import type { Card, ColumnId, Op } from "./types.ts";

export const COLUMNS: readonly { id: ColumnId; name: string }[] = [
  { id: "todo", name: "To do" },
  { id: "doing", name: "In progress" },
  { id: "done", name: "Done" },
];

/** Cards confirmed by the server. until marks that changes up to that point have been received. */
export const Saved = store("saved", { state: { cards: {} as Record<string, Card>, until: 0 } });
/** My changes that aren't confirmed yet. Those to the same card are sent oldest first. */
export const Pending = store("pending", { state: { ops: [] as Op[] } });
/** Text of mine that conflicted with someone else's change. theirs is their version, or null if the card was deleted. */
export type Clash = { id: string; mine: Card; theirs: Card | null };
export const Clashes = store("clashes", { state: { items: [] as Clash[] } });
export const Notice = store("notice", { state: { text: null as string | null } });
export const Filter = store("filter", { state: { text: "" } });
export const App = store("app", { children: [Saved, Pending, Clashes, Notice, Filter] });
/** What is being edited in the details dialog. */
export const Draft = store("draft", { state: { title: "", body: "" } });

/**
 * The cards to show: what the server has, with my changes on top.
 * If a save fails, just removing the change puts things back.
 */
export const cards = query(App, (_, ask): Record<string, Card> => {
  const result = { ...ask(Saved).cards };
  for (const { card, patch } of ask(Pending).ops) {
    const current = result[card];
    if (current) result[card] = { ...current, ...patch };
  }
  return result;
});

/** The changes to send now: the oldest one for each card. */
export const nextOps = query(Pending, ({ ops }) =>
  ops.filter((op, i) => ops.findIndex(({ card }) => card === op.card) === i),
);

const byOrder = (a: Card, b: Card) => a.order - b.order || (a.id < b.id ? -1 : 1);
export const inColumn = (all: Record<string, Card>, column: ColumnId) =>
  Object.values(all)
    .filter((card) => card.column === column)
    .sort(byOrder);

/** The filtered cards in each column. */
export const columns = query(App, (_, ask) => {
  const text = ask(Filter).text.trim();
  return COLUMNS.map(({ id, name }) => ({
    id,
    name,
    cards: inColumn(ask(cards), id).filter(({ title, body }) => `${title}\n${body}`.includes(text)),
  }));
});
