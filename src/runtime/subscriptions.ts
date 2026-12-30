// Remembers what each subscription read, to update only those affected by a change.
import { isDerivation, positionDep, stateDep, type Dep, type Reading, type Track } from "./reading.ts";
import type { Change } from "./transaction.ts";
import type { Snapshot } from "./types.ts";

/** Computes again only when something it read has changed. */
export interface Subscriber {
  /** The order of registration, used to update outer views before inner ones. */
  readonly id: number;
  readonly compute: (track: Track) => unknown;
  readonly listener: (value: any) => void;
  /** What the last computation read. */
  deps: Deps;
  last: unknown;
}

/** By id. */
type Deps = ReadonlyMap<string, Dep>;
const NO_DEPS: Deps = new Map();

/** What a commit changed. */
export interface Changes {
  readonly before: Snapshot;
  readonly after: Snapshot;
  readonly stores: ReadonlySet<string>;
  readonly scenarios: ReadonlySet<string>;
}

export function createSubscriptions({ valueOf }: Reading, onError: (error: unknown) => void) {
  const subscribers = new Set<Subscriber>();
  /** The subscriptions that read something, by the id of the Dep. */
  const readers = new Map<string, Set<Subscriber>>();
  /** Of what is being read, that determined by positions. */
  const derivations = new Map<string, Dep>();
  /** What was shown at the last notification. */
  let notified: Snapshot | null = null;
  let nextId = 0;

  function subscribe(compute: (track: Track) => unknown, listener: (value: any) => void): Subscriber {
    const subscriber: Subscriber = {
      id: nextId++,
      compute,
      listener,
      deps: NO_DEPS,
      last: undefined,
    };
    try {
      subscriber.last = evaluate(subscriber);
    } catch (error) {
      setDeps(subscriber, NO_DEPS);
      throw error;
    }
    subscribers.add(subscriber);
    return subscriber;
  }

  function unsubscribe(subscriber: Subscriber): void {
    if (!subscribers.delete(subscriber)) return;
    setDeps(subscriber, NO_DEPS);
  }

  /** Computes, and updates the index with what was read. */
  function evaluate(subscriber: Subscriber): unknown {
    const deps = new Map<string, Dep>();
    try {
      return subscriber.compute((dep) => deps.set(dep.id, dep));
    } finally {
      setDeps(subscriber, deps);
    }
  }

  function setDeps(subscriber: Subscriber, next: Deps): void {
    const { deps } = subscriber;
    for (const id of deps.keys()) {
      if (next.has(id)) continue;
      const set = readers.get(id);
      set?.delete(subscriber);
      if (set?.size === 0) {
        readers.delete(id);
        derivations.delete(id);
      }
    }
    for (const [id, dep] of next) {
      if (deps.has(id)) continue;
      let set = readers.get(id);
      if (!set) {
        readers.set(id, (set = new Set()));
        if (isDerivation(dep)) derivations.set(id, dep);
      }
      set.add(subscriber);
    }
    subscriber.deps = next;
  }

  /** Computes again, and calls the listener if the result changed. */
  function refresh(subscriber: Subscriber): void {
    // A view updated earlier may have removed it.
    if (!subscribers.has(subscriber)) return;
    try {
      const value = evaluate(subscriber);
      if (Object.is(value, subscriber.last)) return;
      subscriber.last = value;
      subscriber.listener(value);
    } catch (error) {
      onError(error);
    }
  }

  /** Returns the subscriptions reading something that changed since the last notification, in order of registration. */
  function affected(before: Snapshot | null, after: Snapshot, last: Changes | null): Subscriber[] {
    if (!before || before === after) return [];
    const found = new Set<Subscriber>();
    const add = ({ id }: Dep) => {
      for (const subscriber of readers.get(id) ?? []) found.add(subscriber);
    };
    // Right after a commit, what it changed is known. Otherwise, such as after travel, look at everything.
    const known = last?.before === before && last.after === after ? last : null;
    const changed = (record: Change["record"]) =>
      [...(known?.[record] ?? new Set([...Object.keys(before[record]), ...Object.keys(after[record])]))].filter(
        (path) => before[record][path] !== after[record][path],
      );
    for (const path of changed("stores")) add(stateDep(path));
    const moved = changed("scenarios");
    for (const path of moved) add(positionDep(path));
    if (moved.length > 0) {
      for (const dep of derivations.values()) if (valueOf(dep, before) !== valueOf(dep, after)) add(dep);
    }
    return [...found].sort((a, b) => a.id - b.id);
  }

  /** Updates what is affected by now showing something else. last is what the last commit changed. */
  function notify(showing: Snapshot, last: Changes | null): void {
    const before = notified;
    notified = showing;
    for (const subscriber of affected(before, showing, last)) refresh(subscriber);
  }

  function clear(): void {
    for (const subscriber of [...subscribers]) unsubscribe(subscriber);
  }

  return { subscribe, unsubscribe, refresh, notify, clear };
}
