// What goes on outside commits: run, listen, goTo, preload, timers, and handlers waiting for a lock or a condition.
import type { Condition, Time } from "../define/condition.ts";
import type { IsEditable, IsLocked, Maybe, Query } from "../define/query.ts";
import type { GoTo, Preload, RouterPart } from "../define/router.ts";
import type { Scenario } from "../define/scenario.ts";
import type { Service } from "../define/service.ts";
import type { Source } from "../define/source.ts";
import type { Moved, Stayed } from "../define/step.ts";
import type { Store } from "../define/store.ts";
import type { Listen, Run } from "../define/task.ts";
import { LockedError, type Handlers } from "./handlers.ts";
import { MAX_ENTERS, MAX_EVENTS, MAX_TOTAL } from "./limits.ts";
import type { Reading } from "./reading.ts";
import type { Structure } from "./structure.ts";
import type { Transaction } from "./transaction.ts";
import type { AnyPosition, AppState, Cause, Snapshot } from "./types.ts";

interface Active {
  readonly position: AnyPosition;
  readonly controller: AbortController;
}

/** A finished async task, a value that reached listen, the onEnter of a step just entered, or a when waiting for a condition. */
interface Completion {
  readonly path: string;
  readonly active: Active;
  readonly name: string;
  readonly type: "ok" | "next" | "fail" | "enter" | "when";
  readonly handle: ($: any, payload: any) => Moved | Stayed;
  readonly payload?: unknown;
  /** The condition that when waits for. handle receives the value at the time it runs. */
  readonly condition?: Condition;
  /** What reaches the same listen is processed in the order it arrived. */
  readonly listen?: Listen<any>;
  /** Whether it is of goTo. */
  readonly isGoTo?: boolean;
}

/** Something waiting for a lock to be released or a condition to hold, or for goTo to be able to move. */
interface Pending extends Completion {
  /** For goTo, whether it can move now. */
  readonly isThere?: () => boolean;
  /** The lock that refused send. */
  readonly error?: LockedError;
  /** Whether it was already reported that the condition can't be checked. */
  reported?: boolean;
  /** For a condition on time, whether the time has come. */
  due?: boolean;
}

/** The longest delay setTimeout can wait. */
const MAX_DELAY = 2 ** 31 - 1;

/** The app that the tasks belong to. */
export interface Host {
  /** Read only. transact is what changes it. */
  readonly state: Readonly<AppState>;
  /** Whether this is on the server, where listen, preload, conditions on time and services not meant for it do nothing. */
  readonly onServer: boolean;
  /** Told about a service that isn't started on the server, unless it is left to the browser on purpose. */
  readonly onLeft: ((service: Service<any>) => void) | undefined;
  /** What to use in place of services. */
  readonly replaced: ReadonlyMap<Service<any>, unknown>;
  readonly now: () => number;
  readonly onError: (error: unknown) => void;
  readonly transact: (cause: Cause, base: Snapshot, body: (tx: Transaction) => void) => void;
}

export function createTasks(
  host: Host,
  structure: Structure,
  { read }: Reading,
  { invoke, invokeMoving }: Handlers,
  router?: RouterPart,
) {
  const { waitsOf, instancesOf, instanceAt, findPath, lockHolder } = structure;
  const { state, onServer, onLeft, replaced, now, onError, transact } = host;
  /** By the path of the scenario. */
  const running = new Map<string, Active>();
  let pending: Pending[] = [];
  let retrying = false;
  let reconciling = false;
  /** How many more steps can be passed in a row. Lowered once one scenario turns out to go on without end. */
  let maxEnters = MAX_ENTERS;

  /** Aborts the tasks of steps that were left, and starts those of steps that were entered. moved is what the commit changed. */
  function reconcile(moved: ReadonlySet<string>): void {
    for (const path of moved) {
      const active = running.get(path);
      if (!active || state.live.scenarios[path] === active.position) continue;
      running.delete(path);
      active.controller.abort();
    }
    // onEnter and the like commit again from inside. What that enters is started in the next pass, not nested.
    if (reconciling) return;
    reconciling = true;
    maxEnters = MAX_ENTERS;
    try {
      let started: Snapshot["scenarios"] | null = null;
      for (let pass = 0; started !== state.live.scenarios && !state.disposed; pass++) {
        started = state.live.scenarios;
        for (const { path } of instancesOf(state.live)) {
          // Let one go on as far as it can before the next, so that one without end is found early.
          for (let count = pass; startEntered(path, count); count++);
        }
      }
    } finally {
      reconciling = false;
    }
  }

  /** Starts the step of the scenario at path if it was entered. Returns whether that led to another step. */
  function startEntered(path: string, count: number): boolean {
    // A listener or a handler that ran just before may have disposed the app or ended the scenario.
    if (state.disposed || running.has(path) || !state.live.scenarios[path]) return false;
    const { scenario, position } = instanceAt(state.live, path);
    const active: Active = { position, controller: new AbortController() };
    running.set(path, active);
    const waits = waitsOf(scenario, position);
    // If the step is left right away, its run isn't started.
    for (const wait of waits) {
      if (running.get(path) !== active) break;
      if (wait.kind === "enter") {
        const { step: name } = position;
        passThrough({ path, active, type: "enter", name, handle: wait.handle }, count);
      } else if (wait.kind === "value") {
        const { condition, handle } = wait;
        const isTime = condition.kind === "elapsed" || condition.kind === "reached";
        if (isTime && onServer) continue;
        const waiting: Pending = { path, active, type: "when", name: conditionName(condition), handle, condition };
        if (isReady(waiting)) passThrough(waiting, count);
        else {
          pending.push(waiting);
          if (isTime) wake(waiting, condition);
        }
      } else if (wait.kind === "goTo") go(path, active, wait, count);
      // On the server, only the page that was requested is needed.
      else if (wait.kind === "preload" && !onServer) loadAhead(path, wait);
    }
    for (const wait of waits) {
      // A task may have called trySend synchronously and already moved on.
      if (running.get(path) !== active) break;
      if (wait.kind === "run") start(path, active, wait);
      else if (wait.kind === "listen" && !onServer) connect(path, active, wait);
    }
    return state.live.scenarios[path] !== position;
  }

  function passThrough(completion: Completion, count: number): void {
    if (count >= maxEnters) {
      maxEnters = Math.min(maxEnters, 10);
      onError(new Error(`onEnter, conditional when or goTo of "${completion.path}" keeps moving without end`));
      return;
    }
    complete(completion);
  }

  /** What to call for what run or listen was given. */
  const functionOf = <F extends (args: any, second: any) => unknown>(given: F | Service<F>): F =>
    typeof given === "function" ? given : ((replaced.get(given) as F | undefined) ?? given.real);

  /** On the server, whether to leave a task to the browser: the real service may not work there, or do harm. */
  function isLeft(task: Run<any>["task"]): boolean {
    if (!onServer || typeof task === "function" || replaced.has(task) || task.onServer === "run") return false;
    if (task.onServer !== "skip") onLeft?.(task);
    return true;
  }

  function start(path: string, active: Active, wait: Run<any>): void {
    if (isLeft(wait.task)) return;
    const { name } = wait.task;
    const task = functionOf(wait.task);
    new Promise((resolve) => resolve(task(wait.args, active.controller.signal))).then(
      (payload) => complete({ path, active, type: "ok", name, handle: wait.ok, payload }),
      (payload) => complete({ path, active, type: "fail", name, handle: wait.fail, payload }),
    );
  }

  /** The router, or `undefined` after reporting that there is none. */
  function routerFor(path: string, { kind }: GoTo<any> | Preload): RouterPart | undefined {
    if (!router) {
      onError(new Error(`${kind} of "${path}" needs a router. Pass what createRouter returned to createApp as router`));
    }
    return router;
  }

  /** Loads the view of a page, and then moves there. */
  function go(path: string, active: Active, wait: GoTo<any>, count: number): void {
    const { page, ok, fail } = wait;
    const router = routerFor(path, wait);
    if (!router) return;
    const { load, loading, navigate, resolve } = router;
    const common = { path, active, name: `goTo(${page.name})`, isGoTo: true };
    const earlier = read(loading, state.live);
    let isLoading = false;
    let hasFailed = false;
    /** Loads what isn't there yet, and tells whether to move now. */
    const isThere = (): boolean => {
      if (isLoading || hasFailed) return false;
      // This may change while waiting.
      const target = resolve(page, (source) => read(source, state.live));
      if (target === null) return false;
      const ready = load(target);
      if (ready) {
        isLoading = true;
        ready.then(
          () => {
            isLoading = false;
            retryPending();
          },
          (payload) => {
            hasFailed = true;
            complete({ ...common, type: "fail", handle: fail, payload });
          },
        );
        return false;
      }
      // What was asked for before this gives way, but what is asked for after it goes first.
      const requested = read(loading, state.live);
      return requested === null || requested === earlier;
    };
    const arrival: Pending = {
      ...common,
      type: "ok",
      payload: page,
      handle: ($) => {
        $.send(navigate, page);
        return ok($);
      },
      isThere,
    };
    if (isReady(arrival)) passThrough(arrival, count);
    else pending.push(arrival);
  }

  /** Starts loading the view of a page. If it fails, whatever moves there tries again. */
  function loadAhead(path: string, wait: Preload): void {
    const router = routerFor(path, wait);
    if (!router) return;
    try {
      const target = router.resolve(wait.page, (source) => read(source, state.live));
      router.load(target ?? wait.page)?.catch(() => {});
    } catch (error) {
      onError(error);
    }
  }

  /** When the time comes, checks again what is waiting. */
  function wake(waiting: Pending, condition: Time): void {
    const { signal } = waiting.active.controller;
    let left = condition.kind === "elapsed" ? condition.ms : condition.time - now();
    let timer: ReturnType<typeof setTimeout>;
    const sleep = () => {
      const delay = Math.min(Math.max(left, 1), MAX_DELAY);
      timer = setTimeout(() => {
        // The clock may be changed, so compare the time on every wake-up.
        left = condition.kind === "elapsed" ? left - delay : condition.time - now();
        if (left > 0) return sleep();
        waiting.due = true;
        retryPending();
      }, delay);
    };
    sleep();
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }

  /** Opens the connection of a listen. */
  function connect(path: string, active: Active, wait: Listen<any>): void {
    const { source } = wait;
    const { signal } = active.controller;
    let connecting = true;
    let closed = false;
    const arrive = (type: "next" | "fail", handle: Completion["handle"], payload: unknown) => {
      const completion: Completion = { path, active, type, name: source.name, handle, payload, listen: wait };
      if (closed || !isCurrent(completion)) return;
      if (type === "fail") closed = true;
      const waits = connecting || state.busy !== null || pending.some((p) => isSameListen(p, completion));
      if (!waits) {
        complete(completion);
        return;
      }
      pending.push(completion);
      // If still connecting, it is processed at the end of this commit.
      if (!connecting) queueMicrotask(retryPending);
    };
    const fail = (error?: unknown) => arrive("fail", wait.fail, error);

    let disconnect: (() => void) | void = undefined;
    try {
      const args = wait.args((source) => read(source, state.live));
      disconnect = functionOf(source)(args, { next: (value) => arrive("next", wait.next, value), fail, signal });
    } catch (error) {
      fail(error);
    }
    connecting = false;
    if (!disconnect) return;
    const close = () => {
      try {
        disconnect();
      } catch (error) {
        onError(error);
      }
    };
    if (signal.aborted) close();
    else signal.addEventListener("abort", close, { once: true });
  }

  const isSameListen = (a: Completion, b: Completion) =>
    a.listen !== undefined && a.listen === b.listen && a.active === b.active;

  const isCurrent = ({ path, active }: Completion) => !state.disposed && running.get(path) === active;

  /**
   * Commits a completion. If a lock refuses send, applies nothing and holds it until the lock is released.
   * Held results aren't included in snapshots; on restore they are treated as still running.
   */
  function complete(completion: Completion): void {
    if (!isCurrent(completion)) return;
    const { path, type, name, handle, condition } = completion;
    const payload = condition?.kind === "test" ? read(condition.source, state.live) : completion.payload;
    const cause: Cause = { type, name, ...((type === "ok" || type === "next" || type === "fail") && { payload }) };
    try {
      transact(cause, state.live, (tx) => {
        const instance = instanceAt(tx, path);
        if (type === "next") {
          invoke(tx, instance, "next", ($) => handle($, payload));
          return;
        }
        const what =
          type === "enter"
            ? "onEnter"
            : type === "when"
              ? `when(${name})`
              : completion.isGoTo
                ? name
                : `${completion.listen ? "listen" : "run"}(${name})`;
        invokeMoving(tx, instance, "wait", what, ($) => handle($, payload));
      });
    } catch (error) {
      if (error instanceof LockedError) {
        // Keep values that arrived later from overtaking it.
        const next = pending.findIndex((p) => isSameListen(p, completion));
        pending.splice(next < 0 ? pending.length : next, 0, { ...completion, error });
        transact(cause, state.live, (tx) => {
          tx.blocked = { reason: "locked", by: error.holder, waiting: true };
        });
      } else {
        onError(error);
      }
    }
  }

  function holds(condition: Condition, { path, due }: Pending): boolean {
    if (condition.kind === "test") return condition.test(read(condition.source, state.live));
    if (condition.kind === "elapsed") return due === true || condition.ms <= 0;
    if (condition.kind === "reached") return due === true || condition.time <= now();
    const target = findPath(state.live, condition.target);
    return target === undefined || lockHolder(state.live, target, path) === undefined;
  }

  /** Whether it can run now. A condition whose send was refused must still hold when the lock is released. */
  function isReady(waiting: Pending): boolean {
    const { error, condition, isThere } = waiting;
    if (error && lockHolder(state.live, error.target, error.sender) !== undefined) return false;
    try {
      if (isThere) return isThere();
      return !condition || holds(condition, waiting);
    } catch (error) {
      // It is checked after every commit, so don't report the same mistake repeatedly.
      if (!waiting.reported) onError(error);
      waiting.reported = true;
      return false;
    }
  }

  /** The index of the first one that can run now. Of what reached the same listen, only the oldest can. */
  function nextReady(): number {
    const seen = new Map<Active, Set<Listen<any>>>();
    return pending.findIndex((waiting) => {
      const { active, listen } = waiting;
      if (listen) {
        const listens = seen.get(active) ?? new Set();
        if (listens.has(listen)) return false;
        seen.set(active, listens.add(listen));
      }
      return isReady(waiting);
    });
  }

  /** Processes what has become able to run, in the order it started waiting. */
  function retryPending(): void {
    if (retrying) return;
    retrying = true;
    /** How often each scenario went on. Many scenarios may have waited for the same thing, so count them separately. */
    const counts = new Map<string, number>();
    try {
      for (let total = 0; ;) {
        pending = pending.filter(isCurrent);
        const index = nextReady();
        if (index < 0) break;
        const { path } = pending[index]!;
        const count = counts.get(path) ?? 0;
        if (count >= MAX_EVENTS || total >= MAX_TOTAL) {
          onError(new Error("Handlers waiting for a lock or a condition keep triggering each other without end"));
          break;
        }
        const [next] = pending.splice(index, 1) as [Pending];
        complete(next);
        // Just receiving values while staying ends after as many as have arrived.
        if (next.type !== "next" || !isCurrent(next)) {
          counts.set(path, count + 1);
          total++;
        }
      }
    } finally {
      retrying = false;
    }
  }

  function abortAll(): void {
    const all = [...running.values()];
    running.clear();
    pending = [];
    for (const active of all) active.controller.abort();
  }

  return { reconcile, retryPending, abortAll };
}

/** The name of a condition, shown in the history and in errors. */
function conditionName(condition: Condition): string {
  switch (condition.kind) {
    case "unlocked":
      return `unlocked(${condition.target.name})`;
    case "elapsed":
      return `elapsed(${condition.ms})`;
    case "reached":
      return `reached(${condition.time})`;
    case "test":
      return sourceName(condition.source);
  }
}

function sourceName(source: Source<any>): string {
  switch (source.kind) {
    case "query":
      return `query(${(source as Query<any>).owner.name})`;
    case "isEditable":
      return `isEditable(${(source as IsEditable).target.name})`;
    case "isLocked":
      return `isLocked(${(source as IsLocked).target.name})`;
    case "maybe":
      return `maybe(${(source as Maybe<any>).source.name})`;
    default:
      return (source as Store<any> | Scenario<any>).name;
  }
}
