import type { Definition } from "./saved.ts";
import { mismatches, oneOf, parse, print, type ObjectShape, type Shape } from "./shape.ts";

/** A record of the shapes that the published version saves. The contents of telma.lock.json. */
export interface Lock {
  readonly stores: Readonly<Record<string, Entry>>;
  readonly scenarios: Readonly<Record<string, Entry>>;
}

export interface Entry {
  /** The length of the migrate list. */
  readonly version: number;
  /** The shape of each field of the state, or of each step's data. A string if the state can't be split into fields. */
  readonly shape: Fields;
  /** Previous shapes, when the shape changed within the same version. Data in these shapes may still remain. */
  readonly past?: readonly Fields[];
  /** No longer defined. Kept in case the same name comes back. */
  readonly removed?: true;
}

type Fields = string | Readonly<Record<string, string>>;

export interface Comparison {
  /** Changes that could break saved data, such as a missing migrate. */
  readonly errors: string[];
  /** Harmless changes. Only the record needs updating. */
  readonly changes: string[];
  /** The record matching the current definitions. Not used if there are errors. */
  readonly next: Lock;
}

type Kind = Definition["kind"];
const LABEL = { store: "Store", scenario: "Scenario" } as const;

export function compareLock(lock: Lock, definitions: readonly Definition[]): Comparison {
  const errors: string[] = [];
  const changes: string[] = [];

  const entriesOf = (kind: Kind, old: Readonly<Record<string, Entry>>): Record<string, Entry> => {
    const next = new Map<string, Entry>();
    const places = new Map<string, string>();
    for (const definition of definitions) {
      if (definition.kind !== kind) continue;
      const { name, location } = definition;
      const what = `${LABEL[kind]} \`${name}\``;
      const { entry, problems, change } = compareEntry(own(old, name), definition);
      const same = next.get(name);
      if (same && JSON.stringify(same) !== JSON.stringify(entry)) {
        errors.push(
          `${location} ${what} has the same name as one with a different shape at ${places.get(name)}, so they cannot be told apart. Use different names`,
        );
      }
      if (same) continue;
      next.set(name, entry);
      places.set(name, location);
      if (problems.length > 0) errors.push(`${location} ${what} ${problems.join("\n")}`);
      else if (change) changes.push(`${what} ${change}`);
    }
    for (const [name, entry] of Object.entries(old)) {
      if (next.has(name)) continue;
      next.set(name, { ...entry, removed: true });
      if (!entry.removed) {
        changes.push(
          `${LABEL[kind]} \`${name}\` is gone. What was saved for it will be dropped. ` +
            "If you only renamed it, change the name back, or move the data before passing it to createApp",
        );
      }
    }
    return Object.fromEntries([...next].sort(([a], [b]) => (a < b ? -1 : 1)));
  };

  const next = {
    stores: entriesOf("store", lock.stores),
    scenarios: entriesOf("scenario", lock.scenarios),
  };
  return { errors, changes, next };
}

function compareEntry(
  old: Entry | undefined,
  { kind, shape, migrations }: Definition,
): { entry: Entry; problems: string[]; change: string | null } {
  const version = migrations.length;
  const latest: Entry = { version, shape: toFields(kind, shape) };
  if (!old) return { entry: latest, problems: [], change: "was added" };

  const failed = (...problems: string[]) => ({ entry: latest, problems, change: null });
  if (version < old.version) {
    return failed(
      `has fewer migrate steps than before (${old.version} to ${version}). Never remove conversions that have been published`,
    );
  }

  const saved = [old.shape, ...(old.past ?? [])];
  const list = (from: Fields, to: Shape, fill: boolean) =>
    mismatches(fromFields(kind, from), to, { fill }).map(
      ({ path, text }) => `  - ${path ? `\`${path}\`: ` : ""}${text}`,
    );

  if (version > old.version) {
    // The first of the added conversions receives data in the recorded shapes.
    const found = saved.flatMap((from) => list(from, migrations[old.version]!, false));
    return found.length > 0
      ? failed(
          `cannot pass its saved shapes to step ${old.version + 1} of migrate. Fix the type of the argument`,
          ...new Set(found),
        )
      : { entry: latest, problems: [], change: `went from version ${old.version} to ${version}` };
  }

  const found = saved.flatMap((from) => list(from, shape, kind === "store"));
  if (found.length > 0) {
    return failed(
      "changed shape, so saved data cannot be read correctly. Add a conversion to migrate",
      ...new Set(found),
    );
  }
  const past = saved.filter((from) => mismatches(fromFields(kind, from), shape, { exact: true }).length > 0);
  const unchanged = JSON.stringify(latest.shape) === JSON.stringify(old.shape);
  return {
    entry: past.length > 0 ? { ...latest, past } : latest,
    problems: [],
    change: old.removed
      ? "is back"
      : unchanged
        ? null
        : `changed shape. Saved data can still be read as is${renamed(old.shape, latest.shape)}`,
  };
}

/** A warning if a field seems to have been renamed. Added fields are filled in, so this isn't an error. */
function renamed(old: Fields, now: Fields): string {
  if (typeof old === "string" || typeof now === "string") return "";
  const missing = (from: Fields, to: Fields) => {
    const names = new Set(Object.keys(to).map((key) => key.replace(/\?$/, "")));
    return Object.keys(from)
      .map((key) => key.replace(/\?$/, ""))
      .filter((name) => !names.has(name))
      .map((name) => `\`${name}\``);
  };
  const [gone, added] = [missing(old, now), missing(now, old)];
  return gone.length > 0 && added.length > 0
    ? `. However, the contents of ${gone.join(", ")} will not carry over to ${added.join(", ")}. If you renamed a field, add a conversion to migrate`
    : "";
}

// ---- How the record is written ----

function toFields(kind: Kind, shape: Shape): Fields {
  const entries: [string, string][] = [];
  if (kind === "scenario") {
    for (const position of shape.kind === "union" ? shape.members : [shape]) {
      const { fields } = position as ObjectShape;
      const step = fields.get("step")!.shape as Shape & { kind: "leaf" };
      entries.push([JSON.parse(step.text), print(fields.get("data")!.shape)]);
    }
  } else {
    if (shape.kind !== "object" || shape.rest) return print(shape);
    // A trailing ? marks an optional field.
    if ([...shape.fields.keys()].some((name) => name.endsWith("?"))) return print(shape);
    for (const [name, field] of shape.fields) {
      entries.push([field.optional ? `${name}?` : name, print(field.shape)]);
    }
  }
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));
}

function fromFields(kind: Kind, fields: Fields): Shape {
  if (typeof fields === "string") return parse(fields);
  const entries = Object.entries(fields);
  if (kind === "scenario") {
    return oneOf(
      entries.map(([step, data]) => ({
        kind: "object",
        rest: null,
        fields: new Map([
          ["step", { shape: { kind: "leaf", text: JSON.stringify(step) }, optional: false }],
          ["data", { shape: parse(data), optional: false }],
        ]),
      })),
    );
  }
  return {
    kind: "object",
    rest: null,
    fields: new Map(
      entries.map(([key, text]) => {
        const optional = key.endsWith("?");
        return [optional ? key.slice(0, -1) : key, { shape: parse(text), optional }];
      }),
    ),
  };
}

const own = <T>(record: Readonly<Record<string, T>>, name: string): T | undefined =>
  Object.hasOwn(record, name) ? record[name] : undefined;

export const EMPTY_LOCK: Lock = { stores: {}, scenarios: {} };
export const formatLock = (lock: Lock) => `${JSON.stringify(lock, null, 2)}\n`;

export function readLock(text: string): Lock {
  const lock = JSON.parse(text) as Partial<Lock> | null;
  if (typeof lock?.stores !== "object" || typeof lock.scenarios !== "object") {
    throw new Error("stores or scenarios is missing");
  }
  return lock as Lock;
}
