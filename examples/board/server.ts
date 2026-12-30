import type { Out } from "telmajs";
import { Conflict, type Card, type Change, type ColumnId, type Op } from "./types.ts";

/** Runs inside the page in place of a server. What other people do also happens here. */

type State = { cards: Record<string, Card>; log: Change[]; done: string[] };
type Received = { changes: Change[]; until: number };

const STORAGE_KEY = "telma-board-server";
const LATENCY = 600;

const titles: [string, ColumnId][] = [
  ["Gather requirements", "done"],
  ["Sketch the screens", "doing"],
  ["Prepare for failed saves", "doing"],
  ["Try it with the keyboard", "todo"],
  ["Write the docs", "todo"],
  ["Announce it", "todo"],
];
const initial = (): State => ({
  cards: Object.fromEntries(
    titles.map(([title, column], i) => {
      const id = `c${i + 1}`;
      return [id, { id, title, body: "", column, order: i, version: 1 }];
    }),
  ),
  log: [],
  done: [],
});

let state: State | undefined;
/** Read when first needed, so that nothing happens just by loading this file. */
function stored(): State {
  if (!state) {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    state = saved ? (JSON.parse(saved) as State) : initial();
  }
  return state;
}
const connections = new Set<{ out: Out<Received>; until: number }>();

function push() {
  const { log } = stored();
  for (const connection of connections) {
    const changes = log.slice(connection.until);
    if (changes.length === 0) continue;
    connection.until = log.length;
    connection.out.next({ changes, until: connection.until });
  }
}
function record(change: Change) {
  const { cards, log } = stored();
  if ("deleted" in change) delete cards[change.id];
  else cards[change.id] = change;
  log.push(change);
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  setTimeout(push, LATENCY / 2);
}
/** Answers after a short wait. If set to fail, fails just once. */
async function respond<T>(signal: AbortSignal, answer: () => T): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, LATENCY));
  signal.throwIfAborted();
  const fail = document.querySelector<HTMLInputElement>("#fail")!;
  if (fail.checked) {
    fail.checked = false;
    throw new Error("The request failed");
  }
  return answer();
}

// ---- Requests ----

export const fetchBoard = (signal: AbortSignal) =>
  respond(signal, () => ({ cards: Object.values(stored().cards), until: stored().log.length }));

export const saveCard = (op: Op, signal: AbortSignal) =>
  respond(signal, () => {
    const { cards, done } = stored();
    const card = cards[op.card];
    // Don't apply a change again when it is sent again.
    if (card && done.includes(op.id)) return card;
    if (!card || card.version !== op.version) throw new Conflict(card ?? null);
    const next = { ...card, ...op.patch, version: card.version + 1 };
    done.push(op.id);
    record(next);
    return next;
  });

export function watchChanges(since: number, out: Out<Received>): () => void {
  const connection = { out, until: since };
  connections.add(connection);
  const timer = setTimeout(push, LATENCY / 2);
  return () => {
    clearTimeout(timer);
    connections.delete(connection);
  };
}

// ---- What other people do ----

/** The card with this id, or the first card if there is none. */
const cardAt = (id: string | null): Card | undefined => stored().cards[id ?? ""] ?? Object.values(stored().cards)[0];

function change(id: string | null, patch: (card: Card) => Partial<Card>) {
  const card = cardAt(id);
  if (card) record({ ...card, ...patch(card), version: card.version + 1 });
}
export const move = (id: string | null) =>
  change(id, ({ column }) => ({ column: column === "done" ? "todo" : column === "todo" ? "doing" : "done" }));
export const rewrite = (id: string | null) => change(id, ({ title }) => ({ title: `${title} (revised)` }));
export function remove(id: string | null) {
  const card = cardAt(id);
  if (card) record({ id: card.id, deleted: true });
}
export function disconnect() {
  for (const { out } of [...connections]) out.fail(new Error("Disconnected"));
}
export const reset = () => sessionStorage.removeItem(STORAGE_KEY);
