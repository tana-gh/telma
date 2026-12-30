export declare const valueType: unique symbol;

/** Anything that `ask` or `subscribe` can read. */
export interface Source<T> {
  readonly kind: "store" | "query" | "scenario" | "isLocked" | "isEditable" | "maybe";
  readonly [valueType]: T;
}

/** Reads the current value of a store, a query, the position of a scenario and so on. */
export type Ask = <T>(source: Source<T>) => T;

/** Definitions carry markers that exist only in the types. This gives fields the type that has them. */
export const marked = <T>(fields: object): T => fields as T;
