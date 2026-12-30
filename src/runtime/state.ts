import { freeze } from "immer";
import type { Scenario } from "../define/scenario.ts";
import { assertPlain, clonePlain } from "../plain.ts";
import type { AnyPosition } from "./types.ts";

export const startOf = (scenario: Scenario<any>, data: object = {}): AnyPosition =>
  freeze({ step: scenario.start, data }, true);

/** Copies and freezes a given value so that it can't be modified later. */
export function frozenCopy<T>(value: T, path: string): T {
  assertPlain(value, path);
  return freeze(clonePlain(value), true);
}
