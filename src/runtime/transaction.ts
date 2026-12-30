import type { CallEach } from "../define/call.ts";
import type { EventMessage } from "../define/message.ts";
import type { AnyPosition, Blocked, Snapshot } from "./types.ts";

export interface Transaction {
  readonly base: Snapshot;
  /** The same objects as those of base until something in them changes. Always change them with put of Structure. */
  stores: Readonly<Record<string, unknown>>;
  scenarios: Readonly<Record<string, AnyPosition>>;
  /** Everything put has changed, oldest first. Changes that were undone stay here too. */
  readonly log: Change[];
  /** What callEach was matched to. Remembered only if this is committed. */
  readonly synced: [wait: CallEach, items: unknown][];
  /** How many events led to the one being delivered, one causing the next. */
  depth: number;
  queue: { event: EventMessage<any>; payload: unknown; depth: number }[];
  messages: { name: string; payload: unknown }[];
  moves: { scenario: string; from: string | null; to: string }[];
  blocked: Blocked | null;
}

export interface Change {
  readonly record: "stores" | "scenarios";
  readonly path: string;
  /** undefined if there was nothing. */
  readonly before: unknown;
}

export const newTransaction = (base: Snapshot): Transaction => ({
  base,
  stores: base.stores,
  scenarios: base.scenarios,
  log: [],
  synced: [],
  depth: 0,
  queue: [],
  messages: [],
  moves: [],
  blocked: null,
});

/** Paths whose value differs from base. */
export const changedIn = ({ base, log, ...now }: Transaction, record: Change["record"]): ReadonlySet<string> =>
  new Set(log.flatMap((c) => (c.record === record && now[record][c.path] !== base[record][c.path] ? [c.path] : [])));
