// What views are made of, as seen in the types.
import type { App } from "../app.ts";
import type { Args, EventMessage } from "../define/message.ts";
import type { Ask, Source } from "../define/source.ts";

/** The lifetime of one part of a view. Removing it also ends every subscription inside. */
export interface Scope {
  readonly app: App;
  /** How many pages of the router this is inside. `RouterView` sets it, and scopes inside start with the same. */
  depth: number;
  /** Calls apply only when the result of compute has changed, including the first time. */
  watch<T>(compute: (ask: Ask) => T, apply: (value: T) => void): void;
  child(): Scope;
  /** Called just before the elements are removed. */
  onDispose(cleanup: () => void): void;
  /** Redoes every computation inside. The DOM changes only where results differ. */
  refresh(): void;
  dispose(): void;
}

/**
 * Creates one element, or a series of nodes in a `DocumentFragment`. JSX expressions are transformed into this.
 * The first and last nodes of a series must be ones that are never added or removed later.
 */
export type View = (scope: Scope) => Node;

declare const renderedType: unique symbol;

/** The type of a JSX expression. It is really a View, but hides that to be distinct from places that take a function. */
export interface Rendered {
  readonly [renderedType]: true;
}

type Child = Rendered | string | number | null | undefined;

/** The children a wrapper component receives. They are placed where `{children}` is written, and only created then. */
export type Children = Child | readonly Children[];

/** What the function passed to `view` receives first. */
export interface ViewContext {
  /**
   * Reads state. Inside {} in JSX, it follows changes.
   * Inside an event handler, it returns the value at that time.
   */
  readonly ask: <T>(source: Source<T>) => T;
  /** Tells that something happened. Scenarios waiting for it decide whether to change state. */
  readonly emit: <P>(event: EventMessage<P>, ...args: Args<P>) => void;
}

declare const receivedType: unique symbol;

/** Marks received props, so that spreading them onto an element with `{...rest}` allows attributes in the form `() => value`. Exists only in the types. */
export interface Received {
  readonly [receivedType]: true;
}
