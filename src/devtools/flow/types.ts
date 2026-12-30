// The result of the analysis.
export interface Store {
  readonly name: string;
  /** Defined with storeEach. */
  readonly each: boolean;
  readonly children: Set<Store>;
}

export type Trigger =
  | { readonly kind: "event"; readonly message: Message }
  | { readonly kind: "enter" }
  | { readonly kind: "unlocked"; readonly store: Store }
  /** A value satisfied a condition. The condition itself goes into the edge's when. */
  | { readonly kind: "value"; readonly reads: Reads }
  /** A condition on time. value is the expression written in the code. */
  | { readonly kind: "elapsed" | "reached"; readonly value: string }
  | { readonly kind: "listen"; readonly source: string; readonly outcome: "next" | "fail" }
  | { readonly kind: "run"; readonly task: string; readonly outcome: "ok" | "fail" | "restore" }
  /** page is the name of the page, or the expression written in the code. */
  | { readonly kind: "goTo"; readonly page: string; readonly outcome: "ok" | "fail" }
  | { readonly kind: "call"; readonly scenario: Scenario | null; readonly name: string; readonly exit: string };

/** One path through a handler. If to is null, it stays in the same step. */
export interface Edge {
  readonly on: Trigger;
  readonly to: string | null;
  readonly sends: readonly Message[];
  /** The condition for taking this path. Empty if it is always taken, null if it is too complex. */
  readonly when: string | null;
}

export interface Step {
  readonly name: string;
  readonly end: boolean;
  /** Steps wrapped in the same during have the same number. */
  readonly group: number | null;
  readonly runs: string[];
  readonly listens: string[];
  /** Pages that goTo moves to. */
  readonly goesTo: string[];
  /** Pages whose views it starts loading with preload. */
  readonly preloads: string[];
  readonly locks: Set<Store>;
  readonly editables: Set<Store>;
  readonly owns: Set<Store>;
  /** items is the state that callEach's list reads. null for call. */
  readonly calls: { scenario: Scenario | null; name: string; items: Reads | null }[];
  readonly edges: Edge[];
}

export interface Scenario {
  readonly name: string;
  readonly location: string;
  readonly owner: Store | null;
  readonly start: string | null;
  readonly steps: Step[];
}

export type Sender =
  | { readonly kind: "view"; readonly view: string; readonly passed: boolean }
  | { readonly kind: "scenario"; readonly scenario: Scenario; readonly step: string; readonly on: Trigger }
  /** Sent by the router itself, for links, the back button and moves. */
  | { readonly kind: "router" }
  | { readonly kind: "other"; readonly location: string; readonly via: string | null };

export interface Message {
  readonly kind: "command" | "event";
  readonly name: string;
  readonly location: string;
  /** The store it changes. Of events, only a request to the router has one. */
  readonly owner: Store | null;
  readonly senders: Sender[];
}

export interface View {
  readonly name: string;
  readonly location: string;
  readonly reads: Reads;
  /** Stores connected to an input with bind. */
  readonly binds: Set<Store>;
}

export interface Reads {
  readonly stores: Set<Store>;
  readonly scenarios: Set<Scenario>;
  readonly locks: Set<Store>;
  readonly editables: Set<Store>;
}

export interface Problem {
  readonly location: string;
  readonly text: string;
}

export interface Flow {
  readonly scenarios: Scenario[];
  readonly messages: Message[];
  /** Scenarios given to createRouter below the top. They start and end as the page changes. */
  readonly pageScenarios: ReadonlySet<Scenario>;
  readonly views: View[];
  /** Places that couldn't be read from the code. What is listed here is missing from the other results. */
  readonly unread: Problem[];
  /** A $.trySend() that doesn't lead to handling a refusal. */
  readonly unsettled: Problem[];
  /** Places that read a scenario without a key to choose which one. A mistake if callEach runs it. */
  readonly keyless: { readonly scenario: Scenario; readonly location: string }[];
}
