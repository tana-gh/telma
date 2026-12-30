import type { Args, Command, EventMessage } from "./message.ts";
import type { Source } from "./source.ts";
import type { Moved, Stayed, StepArgs, StepData } from "./step.ts";

/**
 * What every handler can use. Use it as the parameter type when moving part of a handler into a function.
 * To send commands there too, use the type for where the handler is written, such as `EventContext`.
 */
export interface Context<S> {
  /** Delivers an event later in the same commit. Events are never refused. */
  emit<P>(event: EventMessage<P>, ...args: Args<P>): this;
  /** Moves to the next step. Naming the current step leaves it and enters it again. */
  to<K extends keyof S & string>(step: K, ...data: StepArgs<StepData<S[K]>>): Moved;
  /** Reads state. Includes what this handler has already changed. */
  ask<T>(source: Source<T>): T;
  /**
   * Makes an id that is unique. Use it instead of making one yourself, so that tests can decide it with `newId` of
   * `createApp`.
   */
  newId(): string;
  /**
   * The current time in milliseconds. Use it instead of `Date.now()`, so that tests can decide it with `now` of `createApp`.
   */
  now(): number;
}

/** What the handlers for the exits of `call` and for `onRestore` receive. */
export interface TryContext<S> extends Context<S> {
  /**
   * Applies a command right away. Another scenario's lock may refuse it,
   * so follow it with `to` and `locked`.
   */
  trySend<P>(command: Command<P>, ...args: Args<P>): TrySent<S>;
}

/** What the handlers of `when` receive for an event. For a condition, they receive `SendContext`. */
export interface EventContext<S> extends TryContext<S> {
  /**
   * Applies a command right away. Another scenario's lock may refuse it, so follow it with `to` or `stay`, and then `locked`.
   */
  trySend<P>(command: Command<P>, ...args: Args<P>): EventTrySent<S>;
  /** Applies a command and stays in the same step. If a lock refuses it, only this command is skipped. */
  sendOrSkip<P>(command: Command<P>, ...args: Args<P>): Stayed;
  /** Stays in the same step. Anything in progress, such as `run`, continues. */
  stay(): Stayed;
}

/**
 * What the handlers for `onEnter`, for a condition of `when`, for `ok` and `fail` of `run` and `goTo`, and for `fail` of
 * `listen` receive.
 * Limited to places where the position and what to do on restore are saved even while waiting.
 */
export interface SendContext<S> extends TryContext<S> {
  /**
   * Applies a command. If a lock refuses it, undoes everything the handler changed and runs the handler
   * again once the lock is released. Locks held by itself, its caller or its callees never refuse it.
   */
  send<P>(command: Command<P>, ...args: Args<P>): Sent<S>;
}

/** What follows `trySend`. */
export interface TrySent<S> {
  /** Applies another command. If any of them is refused, none are applied. */
  trySend<P>(command: Command<P>, ...args: Args<P>): this;
  /** Delivers an event later in the same commit, unless a command was refused. */
  emit<P>(event: EventMessage<P>, ...args: Args<P>): this;
  /** Moves to the next step, unless a command was refused. Follow it with `locked`. */
  to<K extends keyof S & string>(step: K, ...data: StepArgs<StepData<S[K]>>): Refusable<TryContext<S>, Moved>;
}

/** What follows `trySend` in the handlers of `when` for an event, and in `next` of `listen`. */
export interface EventTrySent<S> extends TrySent<S> {
  /** Moves to the next step, unless a command was refused. Follow it with `locked`. */
  to<K extends keyof S & string>(step: K, ...data: StepArgs<StepData<S[K]>>): Refusable<EventContext<S>, Moved>;
  /** Stays in the same step. Follow it with `locked`. */
  stay(): Refusable<EventContext<S>, Stayed>;
}

/** What follows `send`. */
export interface Sent<S> extends Context<S> {
  /** Applies another command. If any of them is refused, all of them wait. */
  send<P>(command: Command<P>, ...args: Args<P>): this;
}

/** What handlers receive when `listen` gets a value. */
export interface ListenContext<S> extends Context<S> {
  /**
   * Applies a command right away. Another scenario's lock may refuse it, so follow it with `to` or `stay`, and then `locked`.
   */
  trySend<P>(command: Command<P>, ...args: Args<P>): EventTrySent<S>;
  /** Applies a command. If a lock refuses it, this value and any that arrive later wait in order until the lock is released. */
  send<P>(command: Command<P>, ...args: Args<P>): ListenSent<S>;
  /** Applies a command and stays in the same step. If a lock refuses it, only this command is skipped. */
  sendOrSkip<P>(command: Command<P>, ...args: Args<P>): Stayed;
  /** Stays in the same step and waits for the next value. */
  stay(): Stayed;
}

/** What follows `send` in `next` of `listen`. */
export interface ListenSent<S> extends Sent<S> {
  /** Stays in the same step and waits for the next value. */
  stay(): Stayed;
}

/** Waiting to be told what to do if `trySend` is refused. */
export interface Refusable<C, R> {
  /** If any `trySend` is refused, undoes everything the handler changed and runs `handle` instead. */
  locked<L extends Moved | Stayed>(handle: ($: C) => L): R | L;
}
