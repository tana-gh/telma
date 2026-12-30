import type { TryContext } from "./context.ts";
import type { Scenario } from "./scenario.ts";
import type { Source } from "./source.ts";
import type { End, Input, Moved, StepData } from "./step.ts";

/** What `call` returns. */
export interface Call<S> {
  readonly kind: "call";
  readonly scenario: Scenario<any>;
  readonly input: object;
  readonly exits: Readonly<Record<string, ($: TryContext<S>, data: any) => Moved>>;
}

type Exits<C> = {
  [K in keyof C as C[K] extends End<any> ? K : never]: StepData<C[K]>;
};

type ExitHandlers<S, C> = {
  [K in keyof Exits<C>]: ($: TryContext<S>, data: Exits<C>[K]) => Moved;
};

/**
 * Runs another scenario and decides the next step for each of its exits. Leaving the step cancels it.
 * If the scenario's entry is written as `Start<D>`, pass it a `D`.
 */
export function call<S, C>(
  scenario: Scenario<C>,
  ...rest: {} extends Input<C>
    ? [exits: ExitHandlers<S, C>] | [input: Input<C>, exits: ExitHandlers<S, C>]
    : [input: Input<C>, exits: ExitHandlers<S, C>]
): Call<S> {
  const [input, exits] = rest.length === 2 ? rest : [{}, rest[0]];
  return { kind: "call", scenario, input: input as object, exits: exits as Call<S>["exits"] };
}

/** What `callEach` returns. */
export interface CallEach {
  /** Set by the router: at most one runs at a time, so it is read without a key and can place ordinary stores. */
  readonly isPage?: true;
  readonly kind: "callEach";
  readonly scenario: Scenario<any>;
  readonly items: Source<readonly any[]>;
  readonly key: (item: any) => string | number;
  readonly input: (item: any) => object;
}

/**
 * Runs another scenario in parallel for each of `items`. Each starts when its item is added and is canceled when it is removed.
 * Items are told apart by `key`. If the contents change but the `key` doesn't, the scenario isn't restarted.
 *
 * One that reaches an exit stays there until its item is removed. To record that it finished, use a command
 * to change the state that `items` comes from. Inside these scenarios, `own` can place only stores defined with `storeEach`.
 *
 * ```ts
 * ready: () => [callEach(saving, ops, { key: (op) => op.id, input: (op) => ({ op }) })],
 * ```
 */
export function callEach<C, T>(
  scenario: Scenario<C>,
  items: Source<readonly T[]>,
  how: { key: (item: T) => string | number } & ({} extends Input<C>
    ? { input?: (item: T) => Input<C> }
    : { input: (item: T) => Input<C> }),
): CallEach {
  const { key, input = () => ({}) } = how as { key: CallEach["key"]; input?: CallEach["input"] };
  return { kind: "callEach", scenario, items, key, input };
}
