// Running scenario handlers: what $ does, and how events and exits lead to other handlers.
import { freeze, produce } from "immer";
import type { Command, EventMessage } from "../define/message.ts";
import type { Source } from "../define/source.ts";
import { end, type Moved, type Stayed } from "../define/step.ts";
import { MAX_EVENTS, MAX_TOTAL } from "./limits.ts";
import type { RouterPart } from "../define/router.ts";
import { assertWithin, ROUTER, ROUTING } from "./paths.ts";
import type { Reading } from "./reading.ts";
import type { Steps } from "./steps.ts";
import type { Instance, Structure } from "./structure.ts";
import type { Transaction } from "./transaction.ts";
import type { AnyPosition } from "./types.ts";

export class LockedError extends Error {
  readonly target: string;
  readonly sender: string;
  readonly holder: string;
  constructor(command: string, target: string, sender: string, holder: string) {
    super(`"${sender}" cannot send ${command}: "${target}" is locked by "${holder}"`);
    this.target = target;
    this.sender = sender;
    this.holder = holder;
  }
}

/**
 * Where a handler is called from. What it can use differs, as in the types of $.
 * when: an event (EventContext). wait: onEnter, a condition, run, goTo, or fail of listen (SendContext).
 * next: next of listen (ListenContext). other: the exits of call, and onRestore (TryContext).
 */
export type Scene = "when" | "wait" | "next" | "other";

const MOVED: Moved = Object.freeze({ moved: true });
const STAYED: Stayed = Object.freeze({ stayed: true });

export interface Clock {
  readonly newId: () => string;
  readonly now: () => number;
}

export type Handlers = ReturnType<typeof createHandlers>;

export function createHandlers(
  structure: Structure,
  { read }: Reading,
  steps: Steps,
  { newId, now }: Clock,
  router?: RouterPart,
) {
  const { put, undo, waitsOf, instancesOf, permanentPath, pathOf, lockHolder } = structure;
  const { enter, leave, keptBetween, syncEach } = steps;

  function applyCommand(tx: Transaction, path: string, command: Command<any>, payload: unknown): void {
    // Whoever moves, nobody gets past redirect.
    if (router && command === router.navigate) {
      const page = router.resolve(payload, (source) => read(source, tx));
      if (page === null) command = router.hold;
      else payload = page;
    }
    tx.messages.push({ name: command.name, payload });
    put(
      tx,
      "stores",
      path,
      produce(tx.stores[path], (draft: any) => {
        command.apply(draft, payload);
      }),
    );
  }

  /** Runs one scenario handler and returns whether it moved to another step. */
  function invoke(tx: Transaction, instance: Instance, scene: Scene, handle: ($: any) => unknown): boolean {
    const { path, scenario } = instance;
    const { queue, messages, moves, log } = tx;
    const lengths = [queue.length, messages.length, moves.length] as const;
    const logged = log.length;
    const rollback = () => {
      undo(tx, logged);
      [queue.length, messages.length, moves.length] = lengths;
    };
    let open = true;
    let next: AnyPosition | null = null;
    const assertOpen = () => {
      if (!open) throw new Error(`The $ of "${path}" cannot be used after its handler has finished`);
    };

    /** Applies a command. If a lock refuses it, returns the details without applying it. */
    const apply = (command: Command<any>, payload: unknown): LockedError | null => {
      const target = pathOf(tx, command.owner);
      assertWithin(permanentPath(scenario.owner), target, `Scenario "${path}"`);
      const holder = lockHolder(tx, target, path);
      if (holder !== undefined) return new LockedError(command.name, target, path, holder);
      applyCommand(tx, target, command, payload);
      return null;
    };
    const move = (step: string, data: object = {}): Moved => {
      if (next) throw new Error(`"${path}" tried to move twice in one handler`);
      const from = tx.scenarios[path]!;
      next = freeze({ step, data }, true);
      const kept = keptBetween(scenario, from, next);
      leave(tx, instance, kept, { moving: true });
      tx.moves.push({ scenario: path, from: from.step, to: step });
      enter(tx, path, scenario, next, kept);
      return MOVED;
    };

    /** What follows trySend. Once refused, does nothing until locked is called. */
    const sent = (first: Command<any>, payload: unknown) => {
      let refused = false;
      const trySend = (command: Command<any>, payload: unknown) => {
        assertOpen();
        if (refused) return;
        const error = apply(command, payload);
        if (!error) return;
        refused = true;
        tx.blocked ??= { reason: "locked", by: error.holder };
      };
      const refusable = (result: Moved | Stayed) => ({
        locked(handle: ($: any) => unknown): unknown {
          assertOpen();
          if (!refused) return result;
          rollback();
          next = null;
          return handle($);
        },
      });
      const chain = {
        trySend(command: Command<any>, ...args: unknown[]) {
          trySend(command, args[0]);
          return chain;
        },
        emit(event: EventMessage<any>, ...args: unknown[]) {
          assertOpen();
          if (!refused) tx.queue.push({ event, payload: args[0], depth: tx.depth + 1 });
          return chain;
        },
        to(step: string, data?: object) {
          assertOpen();
          return refusable(refused ? MOVED : move(step, data));
        },
        ...((scene === "when" || scene === "next") && {
          stay() {
            assertOpen();
            return refusable(STAYED);
          },
        }),
      };
      trySend(first, payload);
      return chain;
    };

    const $ = {
      trySend: (command: Command<any>, ...args: unknown[]) => sent(command, args[0]),
      emit(event: EventMessage<any>, ...args: unknown[]) {
        assertOpen();
        tx.queue.push({ event, payload: args[0], depth: tx.depth + 1 });
        return this;
      },
      to(step: string, data?: object) {
        assertOpen();
        return move(step, data);
      },
      ask(source: Source<any>) {
        assertOpen();
        return read(source, tx);
      },
      newId() {
        assertOpen();
        return newId();
      },
      now() {
        assertOpen();
        return now();
      },
      ...((scene === "when" || scene === "next") && {
        sendOrSkip(command: Command<any>, ...args: unknown[]) {
          assertOpen();
          const error = apply(command, args[0]);
          if (error) tx.blocked ??= { reason: "locked", by: error.holder };
          return STAYED;
        },
        stay() {
          assertOpen();
          return STAYED;
        },
      }),
      ...((scene === "wait" || scene === "next") && {
        send(command: Command<any>, ...args: unknown[]) {
          assertOpen();
          const error = apply(command, args[0]);
          // Undo the whole commit. complete holds it until the lock is released.
          if (error) throw error;
          // send waits when refused and trySend doesn't, so they can't be mixed in one chain.
          const { trySend, ...rest } = $;
          return rest;
        },
      }),
    };
    try {
      handle($);
    } finally {
      open = false;
    }
    if (!next) return false;

    leaveByExit(tx, { ...instance, position: next });
    return true;
  }

  /** If a called scenario has reached an exit, advances its caller in the same commit. */
  function leaveByExit(tx: Transaction, { scenario, parent, position, key }: Instance): void {
    const { step, data } = position;
    // One run by callEach stays at its exit until its item is removed.
    if (!parent || key !== null || scenario.steps[step] !== end) return;
    for (const wait of waitsOf(parent.scenario, parent.position)) {
      if (wait.kind !== "call" || wait.scenario !== scenario) continue;
      invokeMoving(tx, parent, "other", `call(${scenario.name})`, ($) => wait.exits[step]!($, data));
    }
  }

  function invokeMoving(
    tx: Transaction,
    instance: Instance,
    scene: Scene,
    what: string,
    handle: ($: any) => unknown,
  ): void {
    if (!invoke(tx, instance, scene, handle)) {
      throw new Error(`The ${what} handler of "${instance.path}" must move to the next step with $.to()`);
    }
  }

  /**
   * The scenarios that receive an event. A request to move goes to those that would end by it, if any of them waits
   * for it. They then decide whether to move. Otherwise it goes to the router, which moves.
   */
  function receiversOf(tx: Transaction, event: EventMessage<any>, payload: unknown): readonly Instance[] {
    const all = instancesOf(tx);
    if (!router || event !== router.request) return all;
    const { page } = tx.stores[ROUTING] as { page: unknown };
    const to = router.resolve(payload, (source) => read(source, tx)) ?? payload;
    const deciding = all.filter(
      ({ path, scenario, position }) =>
        path.startsWith(`${ROUTER}/`) &&
        waitsOf(scenario, position).some((wait) => wait.kind === "when" && wait.event === event) &&
        router.isEnding(path, page, to),
    );
    return deciding.length > 0 ? deciding : all.filter(({ path }) => path === ROUTER);
  }

  function deliverEvents(tx: Transaction): void {
    let count = 0;
    syncEach(tx);
    // Handlers add to the queue on the way. Removing from the front is slow when it is long.
    for (let next = 0; next < tx.queue.length; next++) {
      const { event, payload, depth } = tx.queue[next]!;
      if (depth > MAX_EVENTS || ++count > MAX_TOTAL) throw new Error("Events keep triggering events without end");
      tx.depth = depth;
      tx.messages.push({ name: event.name, payload });
      for (const instance of receiversOf(tx, event, payload)) {
        for (const wait of waitsOf(instance.scenario, instance.position)) {
          // A move by one that received it earlier may have advanced or ended this scenario.
          if (tx.scenarios[instance.path] !== instance.position) break;
          if (wait.kind === "when" && wait.event === event) {
            invoke(tx, instance, "when", ($) => wait.handle($, payload));
          }
        }
      }
      syncEach(tx);
    }
  }

  return { applyCommand, invoke, invokeMoving, leaveByExit, deliverEvents };
}
