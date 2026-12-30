// <Show>, <For> and <Switch> as written in JSX. The compiler replaces them with regions.ts and list.ts.
import type { StepData } from "../define/step.ts";
import type { Children, Rendered } from "./types.ts";

const notCompiled = (name: string): never => {
  throw new Error(`<${name}> is transformed by the compiler. Add telma() to your Vite config`);
};

/**
 * Shows its children only when `when` is something other than `null`, `undefined`, `false`, `0` or `""`.
 * The elements are reused when the value changes while shown. With `key`, they are recreated when the key changes.
 */
export function Show<T>(_props: {
  /** The value that decides whether to show. */
  when: T;
  /** Makes a key from the value. When the key changes, the elements are recreated. */
  key?: (value: Exclude<T, null | undefined | false | 0 | "">) => string | number;
  /** What to show. As a function, it receives `value`, and `value()` reads the current value of `when`. */
  children: Children | ((value: () => Exclude<T, null | undefined | false | 0 | "">) => Rendered);
}): Rendered {
  return notCompiled("Show");
}

/** A list. Elements with the same key are reused. */
export function For<T>(_props: {
  /** The items to show, in order. */
  each: readonly T[];
  /** Tells items apart. Two items with the same key are an error. */
  key: (item: T) => string | number;
  /** Shows one item. `item()` reads its current value. */
  children: (item: () => T) => Rendered;
}): Rendered {
  return notCompiled("For");
}

type StepOf = { readonly step: PropertyKey; readonly data: unknown };

type DataOf<P extends StepOf, K> = StepData<Extract<P, { step: K }>["data"]>;

/** Steps that can share the display of K. K must also hold the data that the other step's display reads. */
type SameAs<P extends StepOf, K> = {
  [T in P["step"]]: T extends K ? never : DataOf<P, K> extends DataOf<P, T> ? T : never;
}[P["step"]];

type StepCases<P extends StepOf> = {
  readonly [K in P["step"]]: ((data: () => DataOf<P, K>) => Rendered) | SameAs<P, K> | null;
};

type Cases<P extends StepOf | string> = [P] extends [StepOf]
  ? StepCases<P>
  : { readonly [K in P & string]: (() => Rendered) | Exclude<P, K> | null };

/**
 * Changes the display for each step of a scenario, or for each value of a string. Write `null` for those that show
 * nothing. Writing the name of another one gives the same display, and the elements are reused when moving between them.
 */
export function Switch<P extends StepOf | string>(_props: {
  /** The position of a scenario, as in `ask(checkout)`, or a string. */
  on: P;
  /** For each step, a function that shows it. `data()` reads the current data of the step. */
  children: Cases<P>;
}): Rendered {
  return notCompiled("Switch");
}
