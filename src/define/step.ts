declare const endType: unique symbol;

declare const startType: unique symbol;

/** A sign that the scenario moved to the next step. */
export interface Moved {
  readonly moved: true;
}

/** A step where a scenario starts. D is the data received from the caller. */
export interface Start<D = {}> {
  readonly [startType]: D;
}

/** A sign that the scenario stays in the same step. */
export interface Stayed {
  readonly stayed: true;
}

/** A step where a scenario ends. D is the data handed to the caller. */
export interface End<D = {}> {
  readonly [endType]: D;
}

/** The value to write as the definition of an exit step. */
export const end = Object.freeze({ kind: "end" as const });

export type StepData<D> = D extends End<infer E> ? E : D extends Start<infer I> ? I : D;

export type StepArgs<D> = {} extends D ? [data?: D] : [data: D];

/** Where a scenario currently is. */
export type Position<S> = {
  [K in keyof S]: { readonly step: K; readonly data: StepData<S[K]> };
}[keyof S];

type StartKey<S> = {
  [K in keyof S]: S[K] extends Start<any> ? K : never;
}[keyof S];

type StepWithoutData<S> = {
  [K in keyof S]: S[K] extends End<any> ? never : {} extends S[K] ? K : never;
}[keyof S];

/** Steps that can be the entry. If any is written with Start, only those can. */
export type EntryStep<S> = ([StartKey<S>] extends [never] ? StepWithoutData<S> : StartKey<S>) & string;

/** The data received from the caller. "0 extends 1 & S" holds only when S is any. */
export type Input<S> = 0 extends 1 & S ? any : [StartKey<S>] extends [never] ? {} : StepData<S[StartKey<S>]>;
