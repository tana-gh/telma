import { produce } from "immer";
import type { Binding } from "./define/bind.ts";
import type { Args, Command, EventMessage } from "./define/message.ts";
import type { Router } from "./define/router.ts";
import type { RootScenario, Scenario } from "./define/scenario.ts";
import type { Replacement, Service } from "./define/service.ts";
import type { Ask, Source } from "./define/source.ts";
import type { Store } from "./define/store.ts";
import type { Attach } from "./devtools/client/protocol.ts";
import { IS_DEV, IS_PROD, IS_TEST } from "./env.ts";
import { setAt } from "./path.ts";
import { assertPlain } from "./plain.ts";
import { createHandlers } from "./runtime/handlers.ts";
import { createReading } from "./runtime/reading.ts";
import { createSaved, hasSameUnset } from "./runtime/saved.ts";
import { frozenCopy, startOf } from "./runtime/state.ts";
import { createSteps } from "./runtime/steps.ts";
import { createStructure } from "./runtime/structure.ts";
import { createSubscriptions, type Changes } from "./runtime/subscriptions.ts";
import { createTasks } from "./runtime/tasks.ts";
import { changedIn, newTransaction, type Transaction } from "./runtime/transaction.ts";
import type { AppState, Cause, HistoryEntry, Snapshot, SnapshotMeta } from "./runtime/types.ts";

export type { Blocked, Cause, HistoryEntry, Snapshot, SnapshotMeta } from "./runtime/types.ts";

declare global {
  /** Present only on pages opened through the dev server. */
  var __TELMA_DEVTOOLS__: Attach | undefined;
  /** Hands over the state from before a code change reloaded the page. */
  var __TELMA_HOT__:
    | ((root: string) => { snapshot: Snapshot | undefined; track: (app: App) => () => void })
    | undefined;
}

/** What to pass to `createApp`. */
export interface AppOptions {
  /** The store at the top. Together with its children, it holds the whole state. */
  root: Store<any>;
  /** The scenarios to run from the start. Leave out those that others start with `call` or `callEach`. */
  scenarios?: readonly RootScenario[];
  /** What `createRouter` of `telmajs/router` made, if the app has pages. */
  router?: Router;
  /** Made with `replace`: what to use in place of services, as in tests and on a server. By default, the real ones. */
  services?: readonly Replacement[];
  /** If given, restores from here instead of the initial state. */
  snapshot?: Snapshot | undefined;
  /** What `$.newId()` returns. Random UUIDs if omitted. Give your own to know the ids in tests. */
  newId?: () => string;
  /** What `$.now()` returns, also used for conditions on time. `Date.now` if omitted. */
  now?: () => number;
  /**
   * Receives errors that can't be thrown to a caller (in subscribers, or when async tasks finish).
   * If omitted, they are reported by the browser or Node.js as uncaught errors.
   */
  onError?: (error: unknown) => void;
  /**
   * How many history entries to keep. If omitted, 1000 in development and tests, and 0 in production builds.
   * Set it if you use `history` or `travel` in production too.
   */
  historyLimit?: number;
}

/** A running app. Holds the state, and is what views and tests talk to. */
export interface App {
  /**
   * Applies a command. Write what to do when a lock refuses it in `locked` on the return value.
   * If the store is locked, or was placed by a step but is gone now, the command isn't applied but is recorded
   * in the history. A store that has never been placed is an error.
   */
  readonly trySend: <P>(command: Command<P>, ...args: Args<P>) => TrySendResult;
  /**
   * Input to a field connected with `bind`. For tests without views, for example.
   * Outside steps that contain `editable`, it is not applied but is recorded in the history.
   */
  readonly input: <T extends string | boolean>(binding: Binding<T>, value: NoInfer<T>) => void;
  /** Emits an event. Scenarios waiting for it run. */
  readonly emit: <P>(event: EventMessage<P>, ...args: Args<P>) => void;
  /** Reads the state being shown. While viewing the past, gives past values. */
  readonly ask: <T>(source: Source<T>) => T;
  /**
   * Calls `listener` when the value being shown changes, but not on subscribing. Messages can't be sent from inside it.
   * Returns a function that ends the subscription.
   */
  readonly subscribe: <T>(source: Source<T>, listener: (value: T) => void) => () => void;
  /**
   * Tracks what is read with `ask`, and calls `listener` each time the result of `compute` changes.
   * Also called once with the first result. For rendering; it can read the whole app.
   */
  readonly watch: <T>(compute: (ask: Ask) => T, listener: (value: T) => void) => Watcher;
  /** Called after each commit and each change of the point in time being viewed. For development tools, saving and so on. */
  readonly onCommit: (listener: () => void) => () => void;
  /** For saving. Always returns the current state, even while viewing the past. */
  readonly snapshot: () => Snapshot;
  /** A record of each commit, oldest first. Empty in production builds unless `historyLimit` is set. */
  readonly history: readonly HistoryEntry[];
  /** The `seq` of the past entry being viewed. `null` while showing the present. */
  readonly viewing: number | null;
  /** Shows the past. Doesn't affect anything in progress now. */
  readonly travel: (seq: number) => void;
  /** Stops viewing the past and shows the present again. */
  readonly returnToLive: () => void;
  /** Resumes from the point in time being viewed. The history so far is kept. */
  readonly resumeHere: () => void;
  /** Ends the app. Aborts everything in progress, and ends every subscription. */
  readonly dispose: () => void;
}

/** What `app.trySend` returns. */
export interface TrySendResult {
  /** Calls `handle` if a lock refused it. */
  locked(handle: () => void): void;
}

/** What `app.watch` returns. */
export interface Watcher {
  /** Computes again when the result of `compute` may have changed for reasons other than `ask`. */
  refresh(): void;
  /** Stops calling `listener`. */
  dispose(): void;
}

/**
 * Starts an app: creates the state, or restores it from `snapshot`, and runs the scenarios.
 * To show it on a page, pass it to `mount` of `telmajs/dom`. It also works without a page, as in tests.
 */
export function createApp(options: AppOptions): App {
  const hot = globalThis.__TELMA_HOT__?.(options.root.name);
  // The state is from before the code changed, so it may not fit anymore. Then start as if there were none.
  if (hot?.snapshot) {
    try {
      return startApp({ ...options, snapshot: hot.snapshot }, { track: hot.track });
    } catch (error) {
      console.warn("Could not carry over the state from before the code change, so starting without it", error);
    }
  }
  return startApp(options, { track: hot?.track });
}

/** For `telmajs/server` only, which describes what differs from the browser. */
export const startOnServer = (options: AppOptions, onLeft: (service: Service<any>) => void): App =>
  startApp({ ...options, historyLimit: 0 }, { onServer: true, onLeft });

function replacedBy(services: readonly Replacement[] = []): ReadonlyMap<Service<any>, unknown> {
  const replaced = new Map<Service<any>, unknown>();
  for (const { service, by } of services) {
    if (replaced.has(service)) throw new Error(`Service "${service.name}" is replaced twice`);
    replaced.set(service, by);
  }
  return replaced;
}

interface StartOptions {
  /** Told about the app once it has started. Returns what to call when it is disposed. */
  track?: ((app: App) => () => void) | undefined;
  onServer?: boolean;
  /** See Host. */
  onLeft?: ((service: Service<any>) => void) | undefined;
}

function startApp(options: AppOptions, { track, onServer = false, onLeft }: StartOptions = {}): App {
  const router = options.router?.part;
  const roots: readonly Scenario<any>[] = [
    ...(router ? [router.scenarioFor(options.root)] : []),
    ...(options.scenarios ?? []),
  ];
  const newId = options.newId ?? (() => crypto.randomUUID());
  const now = options.now ?? Date.now;
  // Keep history if the devtools are present, even if the dev server runs with NODE_ENV=production.
  const keeps = !IS_PROD || globalThis.__TELMA_DEVTOOLS__ !== undefined;
  const historyLimit = options.historyLimit ?? (keeps ? 1000 : 0);
  const onError =
    options.onError ??
    ((error: unknown) => {
      // Throwing here would stop what comes after it, such as the other subscribers.
      queueMicrotask(() => {
        throw error;
      });
    });

  const state: AppState = { live: { stores: {}, scenarios: {} }, viewing: null, busy: null, disposed: false };
  const history: HistoryEntry[] = [];
  let warned = options.historyLimit !== undefined;
  let seq = 0;
  let lastCommit: Changes | null = null;
  /** The snapshots made by a commit, with their metadata. Those loaded from outside aren't here. */
  const metas = new WeakMap<Snapshot, SnapshotMeta | null>();
  const commitListeners = new Set<() => void>();

  const structure = createStructure(options.root, roots, router?.store);
  const {
    permanent,
    put,
    seal,
    waitsOf,
    instancesOf,
    permanentPath,
    findKnown,
    lockHolder,
    refusalOf,
    assertStructure,
  } = structure;
  const reading = createReading(structure, roots);
  const { read } = reading;
  const subscriptions = createSubscriptions(reading, onError);
  const steps = createSteps(structure, reading);
  const { enter, syncEach, keepSynced } = steps;
  const handlers = createHandlers(structure, reading, steps, { newId, now }, router);
  const { applyCommand, invokeMoving, leaveByExit, deliverEvents } = handlers;
  const { metaOf, loadSnapshot } = createSaved(structure, roots);
  const tasks = createTasks(
    { state, onServer, onLeft, replaced: replacedBy(options.services), now, onError, transact },
    structure,
    reading,
    handlers,
    router,
  );

  const shown = (): Snapshot => state.viewing?.snapshot ?? state.live;

  // ---- Committing ----

  /** Applies all of body's changes, or none of them if it throws. */
  function transact(cause: Cause, base: Snapshot, body: (tx: Transaction) => void, onCommit?: () => void): void {
    const tx = newTransaction(base);
    let stores: ReadonlySet<string>;
    let scenarios: ReadonlySet<string>;
    state.busy = "transaction";
    try {
      body(tx);
      deliverEvents(tx);
      [stores, scenarios] = [changedIn(tx, "stores"), changedIn(tx, "scenarios")];
      // Structure is determined by positions, and those of a commit were already checked.
      if (scenarios.size > 0 || !metas.has(base)) assertStructure(tx);
      for (const path of stores) {
        if (Object.hasOwn(tx.stores, path)) assertPlain(tx.stores[path], path);
      }
      for (const path of scenarios) {
        const position = tx.scenarios[path];
        if (position) assertPlain(position.data, `${path}.${position.step}`);
      }
    } finally {
      state.busy = null;
    }

    seal();
    keepSynced(tx);
    const isSameMeta =
      scenarios.size === 0 &&
      metas.has(base) &&
      [...stores].every((path) => hasSameUnset(base.stores[path], tx.stores[path]));
    const meta = isSameMeta ? metas.get(base)! : metaOf(tx);
    const live: Snapshot = (state.live = Object.freeze({
      stores: Object.freeze(tx.stores),
      scenarios: Object.freeze(tx.scenarios),
      ...(meta && { meta }),
    }));
    metas.set(live, meta);
    lastCommit = { before: base, after: live, stores, scenarios };
    const entry: HistoryEntry = {
      seq: seq++,
      cause,
      messages: tx.messages,
      moves: tx.moves,
      changed: [...stores],
      blocked: tx.blocked,
      snapshot: live,
    };
    lastEntries.set(app, entry);
    if (historyLimit > 0) history.push(entry);
    if (history.length > historyLimit) history.shift();
    onCommit?.();
    // Show the result first, since starting tasks may commit again right away. What waits comes last,
    // since leaving and entering steps decides what is still waiting.
    notify();
    tasks.reconcile(scenarios);
    tasks.retryPending();
  }

  function notify(): void {
    state.busy = "notify";
    try {
      subscriptions.notify(shown(), lastCommit);
      for (const listener of [...commitListeners]) {
        try {
          listener();
        } catch (error) {
          onError(error);
        }
      }
    } finally {
      state.busy = null;
    }
  }

  /**
   * Starts from a saved point. Applies the `onRestore` of each run first.
   * started holds the paths of scenarios that aren't in the saved data and start anew.
   */
  function restoreFrom(cause: Cause, base: Snapshot, started: ReadonlySet<string> = new Set()): void {
    transact(
      cause,
      base,
      (tx) => {
        syncEach(tx);
        for (const instance of instancesOf(base)) {
          if (started.has(instance.path)) {
            tx.moves.push({ scenario: instance.path, from: null, to: instance.position.step });
            continue;
          }
          if (tx.scenarios[instance.path] !== instance.position) continue;
          // When a migration put it at an exit.
          leaveByExit(tx, instance);
          for (const wait of waitsOf(instance.scenario, instance.position)) {
            if (tx.scenarios[instance.path] !== instance.position) break;
            if (wait.kind !== "run" || wait.onRestore === "rerun") continue;
            invokeMoving(tx, instance, "other", `run(${wait.task.name})`, wait.onRestore);
          }
        }
      },
      () => {
        state.viewing = null;
        tasks.abortAll();
      },
    );
  }

  // ---- Operations from outside ----

  function assertIdle(action: string): void {
    if (state.disposed) throw new Error(`Cannot ${action}: the app has been disposed`);
    if (state.busy === "notify") {
      throw new Error(
        `Cannot ${action} inside a change notification. To go on to the next step in response to a change, write it in a scenario`,
      );
    }
    if (state.busy === "transaction") throw new Error(`Cannot ${action} while state is being committed`);
  }

  function assertLive(): void {
    assertIdle("send messages");
    if (state.viewing) throw new Error("Cannot send messages while viewing the past");
  }

  /** Warns in advance about something that works in development but not in production. */
  function warnHistory(): void {
    if (!IS_DEV || IS_TEST || warned) return;
    warned = true;
    console.warn(
      "Production builds keep no history by default. To use history or travel in production, set historyLimit in createApp",
    );
  }

  function travel(target: number): void {
    assertIdle("view the past");
    const entry = history.find((e) => e.seq === target);
    if (!entry) {
      const hint = historyLimit > 0 ? "" : ". To keep history, set historyLimit in createApp";
      throw new Error(`There is no history entry #${target}${hint}`);
    }
    state.viewing = entry;
    notify();
  }

  const app: App = {
    trySend(command, ...args) {
      assertLive();
      const payload = args[0];
      let by: string | undefined;
      transact({ type: "send", name: command.name, payload }, state.live, (tx) => {
        const path = findKnown(tx, command.owner);
        if (path === undefined) {
          tx.blocked = { reason: "inactive" };
          return;
        }
        by = lockHolder(tx, path);
        if (by !== undefined) tx.blocked = { reason: "locked", by };
        else applyCommand(tx, path, command, payload);
      });
      let handled = by === undefined;
      if (IS_DEV && !handled) {
        queueMicrotask(() => {
          if (handled) return;
          console.warn(
            `${command.name} was refused because "${by}" holds a lock. Write what to do when refused with trySend(...).locked(() => ...)`,
          );
        });
      }
      return {
        locked(handle) {
          handled = true;
          if (by !== undefined) handle();
        },
      };
    },
    input({ store, path: keys }, value) {
      assertLive();
      transact({ type: "input", name: [store.name, ...keys].join("."), payload: value }, state.live, (tx) => {
        const path = findKnown(tx, store);
        tx.blocked = path === undefined ? { reason: "inactive" } : refusalOf(tx, path);
        if (path === undefined || tx.blocked) return;
        put(
          tx,
          "stores",
          path,
          produce(tx.stores[path], (draft: any) => {
            // Input that arrives after its item was removed is dropped.
            if (!setAt(draft, keys, value)) tx.blocked = { reason: "inactive" };
          }),
        );
      });
    },
    emit(event, ...args) {
      assertLive();
      const payload = args[0];
      transact({ type: "emit", name: event.name, payload }, state.live, (tx) => {
        tx.queue.push({ event, payload, depth: 1 });
      });
    },
    ask: (source) => read(source, shown()),
    subscribe(source, listener) {
      const subscriber = subscriptions.subscribe((track) => read(source, shown(), track), listener);
      return () => subscriptions.unsubscribe(subscriber);
    },
    watch(compute, listener) {
      const subscriber = subscriptions.subscribe(
        (track) => compute((source) => read(source, shown(), track)),
        listener,
      );
      try {
        listener(subscriber.last as any);
      } catch (error) {
        // The caller gets nothing to dispose, so end the subscription here.
        subscriptions.unsubscribe(subscriber);
        throw error;
      }
      return {
        refresh: () => subscriptions.refresh(subscriber),
        dispose: () => subscriptions.unsubscribe(subscriber),
      };
    },
    onCommit(listener) {
      commitListeners.add(listener);
      return () => {
        commitListeners.delete(listener);
      };
    },
    snapshot: () => state.live,
    get history() {
      warnHistory();
      return history;
    },
    get viewing() {
      return state.viewing?.seq ?? null;
    },
    travel(target) {
      warnHistory();
      travel(target);
    },
    returnToLive() {
      assertIdle("return to the present");
      state.viewing = null;
      notify();
    },
    resumeHere() {
      assertIdle("resume");
      const { viewing } = state;
      if (!viewing) throw new Error("Choose the point to resume from with travel()");
      restoreFrom({ type: "resume", name: `#${viewing.seq}` }, viewing.snapshot);
    },
    dispose() {
      state.disposed = true;
      subscriptions.clear();
      commitListeners.clear();
      tasks.abortAll();
      detach?.();
      untrack?.();
    },
  };

  errorHandlers.set(app, onError);
  if (options.router) routers.set(app, options.router);

  // ---- Starting ----

  const names = new Set<string>();
  for (const scenario of roots) {
    if (names.has(scenario.name)) throw new Error(`Duplicate scenario name: "${scenario.name}"`);
    names.add(scenario.name);
    permanentPath(scenario.owner);
  }

  if (options.snapshot) {
    const { snapshot, started } = loadSnapshot(options.snapshot);
    restoreFrom({ type: "restore", name: "snapshot" }, snapshot, started);
  } else {
    const stores = Object.fromEntries([...permanent].map(([m, path]) => [path, frozenCopy(m.initial, path)]));
    transact({ type: "start", name: options.root.name }, { stores, scenarios: {} }, (tx) => {
      for (const scenario of roots) enter(tx, scenario.name, scenario, startOf(scenario));
    });
  }
  const detach = globalThis.__TELMA_DEVTOOLS__?.(app, {
    name: options.root.name,
    history,
    travel,
    shown,
  });
  const untrack = track?.(app);
  return app;
}

const lastEntries = new WeakMap<App, HistoryEntry>();
const errorHandlers = new WeakMap<App, (error: unknown) => void>();
const routers = new WeakMap<object, Router>();

/** Finds the router of an app, which was passed to createApp or createServerApp. */
export const routerOf = (app: object): Router | undefined => routers.get(app);
export const setRouter = (app: object, router: Router): unknown => routers.set(app, router);

/** The record of the last commit, available even when no history is kept. For use inside Telma only. */
export const lastEntryOf = (app: App): HistoryEntry | undefined => lastEntries.get(app);

/** Passes an error from a view to the onError of its app. */
export const reportTo = (app: App, error: unknown): void => errorHandlers.get(app)!(error);
