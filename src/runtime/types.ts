// What the parts of the runtime hand to each other.

export interface AnyPosition {
  readonly step: string;
  readonly data: any;
}

/** The state of the whole app. It can be saved as JSON. Keys that start with `"@"` belong to the router, if there is one. */
export interface Snapshot {
  /** Keys are paths from the root, such as `"app/cart"`. */
  readonly stores: Readonly<Record<string, unknown>>;
  /** Keys are paths from the caller, such as `"checkout/login"`, or `"board/saving[key]"` for `callEach`. */
  readonly scenarios: Readonly<Record<string, AnyPosition>>;
  /** Notes for loading by later versions. Omitted if there is nothing to write. */
  readonly meta?: SnapshotMeta;
}

/** What `meta` of `Snapshot` holds. Written and read by Telma. */
export interface SnapshotMeta {
  /** The length of the `migrate` list. Omitted if 0. Keys are the same as in `stores` and `scenarios`. */
  readonly stores?: Readonly<Record<string, number>>;
  readonly scenarios?: Readonly<Record<string, number>>;
  /** Names of fields without a value, to tell them apart from fields added to the definition later. */
  readonly unset?: Readonly<Record<string, readonly string[]>>;
}

/** What started a commit. */
export interface Cause {
  /**
   * - `start`, `restore` and `resume`: the app started, or went on from saved state or from the past.
   * - `send`, `emit` and `input`: called on the app from outside, as by a view.
   * - `ok` and `fail`: a `run` or `goTo` finished.
   * - `next` and `fail`: `listen` received a value or was cut off.
   * - `enter` and `when`: `onEnter`, or a condition of `when` that came to hold.
   */
  readonly type: "start" | "restore" | "resume" | "send" | "emit" | "input" | "ok" | "next" | "fail" | "enter" | "when";
  /**
   * The name of the message or task. For `input`, the field written; for `enter`, the step; for `when`, the condition
   * waited for; for `start`, the root store; for `restore`, `"snapshot"`; for `resume`, `"#"` and the `seq` resumed from.
   */
  readonly name: string;
  /** The value sent, received or entered, if any. */
  readonly payload?: unknown;
}

/** Why a command was not applied. */
export type Blocked =
  /** With `waiting`, nothing was done and it is waiting for the lock to be released. */
  | { readonly reason: "locked"; readonly by: string; readonly waiting?: true }
  /** The store or the item to change isn't there anymore. */
  | { readonly reason: "inactive" }
  /** The current step doesn't accept input connected with `bind`. */
  | { readonly reason: "readonly" };

/** The record of one commit. */
export interface HistoryEntry {
  /** A number that goes up with each commit. Pass it to `travel`. */
  readonly seq: number;
  /** What started this commit. */
  readonly cause: Cause;
  /** The commands applied and the events delivered, in order. */
  readonly messages: readonly { readonly name: string; readonly payload: unknown }[];
  /** Moves between steps. Scenarios that were just started, as by `call` or `callEach`, have `null` as `from`. */
  readonly moves: readonly {
    readonly scenario: string;
    readonly from: string | null;
    readonly to: string;
  }[];
  /** Paths of the stores whose state changed, or that were added or removed. */
  readonly changed: readonly string[];
  /** Why a command was not applied. */
  readonly blocked: Blocked | null;
  /** The state right after this commit. */
  readonly snapshot: Snapshot;
}

/** What changes while an app runs. */
export interface AppState {
  /** The present, even while viewing the past. */
  live: Snapshot;
  /** The past entry being viewed. */
  viewing: HistoryEntry | null;
  /** What is going on that messages can't be sent during. */
  busy: "transaction" | "notify" | null;
  disposed: boolean;
}
