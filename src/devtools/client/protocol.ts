import type { App, HistoryEntry, Snapshot } from "../../app.ts";

/** What the app's page and the devtools page send each other. The values of state and messages are never sent. */
export const CHANNEL = "telma-devtools";

export interface Position {
  readonly scenario: string;
  readonly step: string;
}

export interface Entry {
  readonly seq: number;
  /** A description made up only of names. */
  readonly text: string;
}

export interface AppState {
  /** Changes on every reload. */
  readonly id: string;
  readonly name: string;
  /** While viewing the past, the number of that history entry. */
  readonly viewing: number | null;
  /** The positions at the point in time being shown. */
  readonly positions: readonly Position[];
  /** The number of the oldest entry still kept. Everything before it was dropped. */
  readonly first: number;
  /** true if entries is the whole history; false if it is what was added since the last send. */
  readonly all: boolean;
  /** Oldest first. */
  readonly entries: readonly Entry[];
}

export interface ToPanel {
  readonly type: "state";
  /** Which tab the app is in. Stays the same across reloads. */
  readonly page: string;
  /** null means that the page was closed or is reloading. */
  readonly apps: readonly AppState[] | null;
}

export type Action =
  | { readonly type: "travel"; readonly seq: number }
  | { readonly type: "live" }
  | { readonly type: "resume" };

export type ToPage =
  | { readonly type: "hello" }
  | { readonly type: "act"; readonly page: string; readonly app: string; readonly action: Action };

/** The inside of an app, shown only to the devtools. */
export interface Internals {
  readonly name: string;
  readonly history: readonly HistoryEntry[];
  travel(seq: number): void;
  /** The state at the point in time being shown. */
  shown(): Snapshot;
}

/** Where createApp registers with the devtools. Call the returned function when the app is disposed. */
export type Attach = (app: App, internals: Internals) => () => void;
