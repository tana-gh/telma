import type { LastReturns, Migration } from "./migrate.ts";
import { marked, type Source } from "./source.ts";
import type { End, end, EntryStep, Input, Position, StepData } from "./step.ts";
import type { Preload } from "./router.ts";
import type { Store } from "./store.ts";
import type { Editable, Lock, Own, Wait, When, WhenTrue } from "./wait.ts";

declare const inputType: unique symbol;

declare const stepsType: unique symbol;

/** For each step, a function from its data to what it waits for. For exits, `end`. */
export type Steps<S> = {
  readonly [K in keyof S]: S[K] extends End<any> ? typeof end : (data: StepData<S[K]>) => readonly Wait<S>[];
};

/** What can be kept across several steps. */
export type SharedWait<S> = When<S> | WhenTrue<S> | Lock | Editable | Own | Preload;

/** What the function passed as the steps of a scenario receives. */
export interface ScenarioTools<S> {
  /**
   * Wraps several steps and writes once what is in effect during all of them.
   * An `own` in `shared` is created on entering the group and kept until leaving it.
   */
  readonly during: <K extends keyof S>(
    shared: (data: StepData<S[K]>) => readonly SharedWait<S>[],
    steps: Pick<Steps<S>, K>,
  ) => Pick<Steps<S>, K>;
}

type AnySteps = Record<string, typeof end | ((data: any) => readonly Wait<any>[])>;

function during(shared: (data: any) => readonly SharedWait<any>[], steps: AnySteps): AnySteps {
  const span = {};
  return Object.fromEntries(
    Object.entries(steps).map(([name, step]) => {
      if (typeof step !== "function") return [name, step];
      const both = (data: any) => [
        ...shared(data).map((wait) => (wait.kind === "own" ? { ...wait, span } : wait)),
        ...step(data),
      ];
      return [name, both];
    }),
  );
}

/** A definition made with `scenario`. S lists the steps and their data. Reading it with `ask` gives its position. */
export interface Scenario<S> extends Source<Position<S>> {
  readonly kind: "scenario";
  readonly name: string;
  readonly owner: Store<any>;
  readonly start: string;
  readonly steps: Readonly<Record<string, typeof end | ((data: any) => readonly Wait<any>[])>>;
  readonly migrations: readonly Migration[];
  readonly [stepsType]: S;
  readonly [inputType]: (input: Input<S>) => void;
}

/**
 * A scenario that can start without being given a value.
 * inputType is a function so that a scenario whose entry needs a value doesn't fit here.
 */
export type RootScenario = ScenarioTaking<{}>;

/** A scenario that can start when given P. */
export type ScenarioTaking<P> = Scenario<any> & { readonly [inputType]: (input: P) => void };

/**
 * A flow that spans several steps. It can only act on `owner` and its descendants, except that any scenario can move
 * to another page of a router.
 * S lists the steps and the data each one holds. Mark the entry with `Start` and the exits with `End` where needed.
 *
 * It begins at the step named `start`. `steps` gives, for each step, a function from its data to what it waits for,
 * or `end` for an exit. To share something among several steps, pass a function instead, and use `during`
 * from its argument.
 *
 * ```ts
 * type Checkout = { idle: {}; paying: { amount: number }; done: End };
 *
 * const checkout = scenario<Checkout>("checkout", App, "idle", {
 *   idle: () => [when(BuyPressed).do(($) => $.to("paying", { amount: $.ask(total) }))],
 *   paying: () => [when(PaymentConfirmed).do(($) => $.to("done")), when(CancelPressed).do(($) => $.to("idle"))],
 *   done: end,
 * });
 * ```
 *
 * Each time the name or data of a step changes, append a conversion from a position in the previous
 * shape to `migrate`. Never remove or reorder what you have added.
 */
export function scenario<S extends { [K in keyof S]: object }>(
  name: string,
  owner: Store<any>,
  start: EntryStep<S>,
  steps: Steps<S> | ((tools: ScenarioTools<S>) => Steps<S>),
  { migrate = [] }: { migrate?: LastReturns<Position<S>> } = {},
): Scenario<S> {
  if (name === "" || /[/[\]]/.test(name)) {
    throw new Error(`A scenario name cannot be empty or contain "/", "[" or "]": "${name}"`);
  }
  const tools = marked<ScenarioTools<S>>({ during });
  return marked<Scenario<S>>({
    kind: "scenario",
    name,
    owner,
    start,
    steps: typeof steps === "function" ? steps(tools) : steps,
    migrations: migrate,
  });
}
