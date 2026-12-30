// How each definition writes conversions from the shapes of old saved data.

/** Turns data saved in the previous shape into the next shape. */
export type Migration = (old: any) => unknown;

/** Checks only the return value of the last conversion. */
export type LastReturns<T> = readonly [] | readonly [...Migration[], (old: any) => T];

/** The return value of each conversion must fit the argument of the next, and the last one must be T. */
type Chain<F extends readonly Migration[], T> = F extends readonly [
  Migration,
  infer Next extends Migration,
  ...infer Rest extends Migration[],
]
  ? readonly [(old: any) => Parameters<Next>[0], ...Chain<[Next, ...Rest], T>]
  : readonly [(old: any) => T];

/**
 * Checks how migrate is written. F isn't inferred when the state type is given explicitly,
 * so then the conversions in between can't be checked.
 */
export type Migrate<S, F extends readonly Migration[]> = number extends F["length"]
  ? LastReturns<NoInfer<S>>
  : F & Chain<NoInfer<F>, NoInfer<S>>;
