/** One condition, written as it reads when it holds and when it doesn't. */
export interface Fact {
  readonly yes: string;
  readonly no: string;
}

interface Term extends Fact {
  readonly holds: boolean;
}

/** Any one of several groups, each of which must hold in full. Becomes null, and is no longer followed, if it gets too complex. */
export type Condition = readonly (readonly Term[])[] | null;

const MAX_ALTERNATIVES = 4;

/** No condition. */
export const ALWAYS: Condition = [[]];

const same = (a: Term, b: Term) => a.yes === b.yes && a.holds === b.holds;
const opposite = (a: Term, b: Term) => a.yes === b.yes && a.holds !== b.holds;
/** Whether every condition of b is contained in a. */
const includes = (a: readonly Term[], b: readonly Term[]) => b.every((t) => a.some((u) => same(t, u)));

export function assume(condition: Condition, fact: Fact, holds: boolean): Condition {
  const term = { ...fact, holds };
  return condition && condition.map((all) => (all.some((t) => same(t, term)) ? all : [...all, term]));
}

/** The condition that either holds. When both sides of a branch are present, removes that branch. */
export function either(a: Condition, b: Condition): Condition {
  if (!a || !b) return [a, b].some((c) => c?.some((all) => all.length === 0)) ? ALWAYS : null;
  let groups = [...a, ...b];
  for (let changed = true; changed;) {
    changed = false;
    // "A, or not A and B" is the same as "A or B".
    groups = groups.map((group) => {
      // Removing one changes the grounds for removing the others, so remove them one at a time.
      const needless = group.find((term) => {
        const rest = group.filter((t) => t !== term);
        return groups.some((other) => {
          const found = other !== group && other.find((t) => opposite(t, term));
          return (
            found &&
            includes(
              rest,
              other.filter((t) => t !== found),
            )
          );
        });
      });
      if (!needless) return group;
      changed = true;
      return group.filter((t) => t !== needless);
    });
    groups = groups.filter(
      (group, i) =>
        !groups.some((other, j) => {
          if (i === j || !includes(group, other)) return false;
          return other.length < group.length || j < i;
        }),
    );
  }
  return groups.length > MAX_ALTERNATIVES ? null : groups;
}

/** Turns it into a string close to code. Returns an empty string if there is no condition, and null if it is too complex. */
export function format(condition: Condition): string | null {
  if (!condition) return null;
  return condition
    .map((all) => {
      const text = all.map((t) => (t.holds ? t.yes : t.no)).join(" && ");
      if (condition.length > 1) return all.length > 1 ? `(${text})` : text;
      return all.length > 1 ? text : text.replace(/^\((.*)\)$/, (whole, inner) => (balanced(inner) ? inner : whole));
    })
    .join(" || ");
}

/** Whether the parentheses still match after removing the outer pair. */
function balanced(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === "(") depth++;
    if (c === ")" && --depth < 0) return false;
  }
  return depth === 0;
}
