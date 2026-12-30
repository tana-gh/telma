import { parseSync } from "vite";
import type { Node } from "../compiler/ast.ts";

/**
 * The shape of a saved value. Aliases are expanded, so the same shape gives the same string however it was written.
 * For types that contain themselves, this is a cyclic object.
 */
export type Shape =
  /** string, "idle", null and so on. text is TypeScript syntax. */
  | { readonly kind: "leaf"; readonly text: string }
  | { readonly kind: "array"; item: Shape }
  | { readonly kind: "tuple"; readonly items: { shape: Shape; mode: "" | "?" | "..." }[] }
  | { readonly kind: "union"; members: Shape[] }
  | ObjectShape;

export interface ObjectShape {
  readonly kind: "object";
  readonly fields: Map<string, Field>;
  /** The value of fields without fixed names, as in Record. */
  rest: Shape | null;
}

export interface Field {
  readonly shape: Shape;
  /** Whether the value may be absent. JSON drops undefined fields, so this includes T | undefined. */
  readonly optional: boolean;
}

export const leaf = (text: string): Shape => ({ kind: "leaf", text });
/** A value whose contents can't be checked. */
export const UNKNOWN = leaf("unknown");
/** A secret value. Its contents aren't saved, so their type makes no difference. */
export const SECRET = leaf("Secret");

/** Flattens nested unions, and merges true | false into boolean. */
export function flatten(members: readonly Shape[]): Shape[] {
  const flat = members.flatMap((m) => (m.kind === "union" ? m.members : [m]));
  const has = (text: string) => flat.some((m) => m.kind === "leaf" && m.text === text);
  if (!has("true") || !has("false")) return flat;
  const rest = flat.filter((m) => m.kind !== "leaf" || !/^(true|false|boolean)$/.test(m.text));
  return [...rest, leaf("boolean")];
}

export function oneOf(shapes: readonly Shape[]): Shape {
  const members = flatten(shapes);
  return members.length === 1 ? members[0]! : { kind: "union", members };
}

// ---- To and from strings ----

const NAME = /^[A-Za-z_$][\w$]*$/;

/** Writes it as a TypeScript type. A shape the same as the nth one outward is written Recursive<n>. */
export function print(shape: Shape, outer: readonly Shape[] = []): string {
  if (shape.kind === "leaf") return shape.text;
  const depth = outer.indexOf(shape);
  if (depth >= 0) return `Recursive<${depth + 1}>`;
  const inner = [shape, ...outer];
  const grouped = (item: Shape) => {
    const text = print(item, inner);
    return item.kind === "union" && text.includes(" | ") && !text.startsWith("Recursive<") ? `(${text})` : text;
  };
  switch (shape.kind) {
    case "array":
      return `${grouped(shape.item)}[]`;
    case "tuple":
      return `[${shape.items
        .map(({ shape, mode }) => (mode === "..." ? `...${grouped(shape)}[]` : `${grouped(shape)}${mode}`))
        .join(", ")}]`;
    case "union":
      return [...new Set(shape.members.map((m) => print(m, inner)))].sort().join(" | ") || "never";
    case "object": {
      const fields = [...shape.fields]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, { shape, optional }]) => {
          const key = NAME.test(name) ? name : JSON.stringify(name);
          return `${key}${optional ? "?" : ""}: ${print(shape, inner)}`;
        });
      if (shape.rest) fields.push(`[key: string]: ${print(shape.rest, inner)}`);
      return fields.length > 0 ? `{ ${fields.join("; ")} }` : "{}";
    }
  }
}

/** The reverse of print. */
export function parse(text: string): Shape {
  const source = `type T = ${text};`;
  const { program, errors } = parseSync("shape.ts", source);
  const alias = program.body[0] as unknown as Node | undefined;
  if (errors.length > 0 || program.body.length !== 1 || alias?.type !== "TSTypeAliasDeclaration") {
    throw new Error(`Cannot read the shape: ${text}`);
  }
  const read = (node: Node, outer: readonly Shape[]): Shape => {
    switch (node.type) {
      case "TSParenthesizedType":
        return read(node.typeAnnotation, outer);
      case "TSArrayType": {
        const shape: Shape = { kind: "array", item: UNKNOWN };
        shape.item = read(node.elementType, [shape, ...outer]);
        return shape;
      }
      case "TSUnionType": {
        const shape: Shape = { kind: "union", members: [] };
        shape.members = flatten((node.types as Node[]).map((type) => read(type, [shape, ...outer])));
        return shape;
      }
      case "TSTupleType": {
        const shape: Shape = { kind: "tuple", items: [] };
        for (const item of node.elementTypes as Node[]) {
          const mode = item.type === "TSRestType" ? "..." : item.type === "TSOptionalType" ? "?" : "";
          const type = mode === "" ? item : (item.typeAnnotation as Node);
          const element = mode === "..." ? (type.elementType as Node) : type;
          shape.items.push({ shape: read(element, [shape, ...outer]), mode });
        }
        return shape;
      }
      case "TSTypeLiteral": {
        const shape: ObjectShape = { kind: "object", fields: new Map(), rest: null };
        for (const member of node.members as Node[]) {
          const value = read(member.typeAnnotation.typeAnnotation, [shape, ...outer]);
          if (member.type === "TSIndexSignature") shape.rest = value;
          else {
            const name: string = member.key.name ?? String(member.key.value);
            shape.fields.set(name, { shape: value, optional: member.optional === true });
          }
        }
        return shape;
      }
      case "TSTypeReference":
        if (node.typeName.name === "Recursive") {
          const target = outer[Number(node.typeArguments?.params[0]?.literal?.value) - 1];
          if (target) return target;
        } else if (node.typeName.name === "Secret") return SECRET;
        throw new Error(`Cannot read the shape: ${text}`);
      default:
        return leaf(source.slice(node.start, node.end));
    }
  };
  return read(alias.typeAnnotation, []);
}

// ---- Comparing ----

export interface Mismatch {
  /** The location within the value. Empty for the value itself. */
  readonly path: string;
  readonly text: string;
}

interface Rules {
  /** Fields missing at the outermost level are filled in with initial values. */
  readonly fill?: boolean;
  /** Counts fields that are filled in and extra fields as mismatches too. */
  readonly exact?: boolean;
}

/** The places where a value saved in shape from can't be read as shape to. Empty if all of it can. */
export function mismatches(from: Shape, to: Shape, rules: Rules = {}): Mismatch[] {
  /** Pairs being checked. If a cyclic shape comes back to the same pair, everything up to there matches. */
  const active: [Shape, Shape][] = [];

  const compare = (from: Shape, to: Shape, path: string): Mismatch[] => {
    if (from === to || active.some(([f, t]) => f === from && t === to)) return [];
    active.push([from, to]);
    const found = check(from, to, path);
    active.pop();
    return found;
  };
  const differs = (from: Shape, to: Shape, path: string): Mismatch[] => [
    { path, text: `a value saved as ${quote(from)} cannot be read as ${quote(to)}` },
  ];

  const check = (from: Shape, to: Shape, path: string): Mismatch[] => {
    if (to.kind === "leaf" && to.text === "unknown") return [];
    if (from.kind === "union") return from.members.flatMap((member) => compare(member, to, path));
    if (to.kind === "union") {
      if (to.members.some((member) => compare(from, member, path).length === 0)) return [];
      // If there is only one candidate to compare with, go on to show what differs inside it.
      const similar = to.members.filter((member) => member.kind === from.kind);
      const tagged = similar.filter((member) => sharesTag(from, member));
      const [only, ...others] = tagged.length > 0 ? tagged : similar;
      return only && others.length === 0 && from.kind !== "leaf" ? compare(from, only, path) : differs(from, to, path);
    }
    if (from.kind === "leaf" && to.kind === "leaf") {
      return from.text === to.text || baseOf(from.text) === to.text ? [] : differs(from, to, path);
    }
    if (from.kind === "array" && to.kind === "array") return compare(from.item, to.item, `${path}[]`);
    if (from.kind === "tuple" && to.kind === "array") {
      return from.items.flatMap(({ shape }, i) => compare(shape, to.item, `${path}[${i}]`));
    }
    if (from.kind === "tuple" && to.kind === "tuple") {
      const sameLength =
        from.items.length <= to.items.length &&
        to.items.every(({ mode }, i) => {
          const old = from.items[i]?.mode;
          return old === undefined ? mode !== "" : old === mode || (old === "" && mode === "?");
        });
      return sameLength
        ? from.items.flatMap(({ shape }, i) => compare(shape, to.items[i]!.shape, `${path}[${i}]`))
        : differs(from, to, path);
    }
    if (from.kind === "object" && to.kind === "object") return compareObjects(from, to, path);
    return differs(from, to, path);
  };

  const compareObjects = (from: ObjectShape, to: ObjectShape, path: string): Mismatch[] => {
    const found: Mismatch[] = [];
    const at = (name: string) => (path ? `${path}.${name}` : name);
    for (const [name, field] of to.fields) {
      const old = from.fields.get(name) ?? (from.rest && { shape: from.rest, optional: true });
      if (old) {
        if (old.optional && !field.optional) {
          found.push({ path: at(name), text: "may have been saved without a value" });
        }
        found.push(...compare(old.shape, field.shape, at(name)));
      } else if (!field.optional && (rules.exact || !rules.fill || path !== "")) {
        found.push({ path: at(name), text: "is missing from the saved value" });
      }
    }
    for (const [name, old] of from.fields) {
      if (to.fields.has(name)) continue;
      if (to.rest) found.push(...compare(old.shape, to.rest, at(name)));
      else if (rules.exact) found.push({ path: at(name), text: "is an extra field" });
    }
    if (from.rest) {
      if (to.rest) found.push(...compare(from.rest, to.rest, `${path}[]`));
      else if (rules.exact) found.push({ path, text: "has extra fields" });
    }
    return found;
  };

  const unique = new Map(compare(from, to, "").map((m) => [`${m.path}\0${m.text}`, m]));
  return [...unique.values()];
}

const quote = (shape: Shape) => {
  const text = print(shape);
  return `\`${text.length > 80 ? `${text.slice(0, 80)}…` : text}\``;
};

function baseOf(literal: string): string {
  if (literal === "true" || literal === "false") return "boolean";
  if (/^["'`]/.test(literal)) return "string";
  return /^-?[\d.]/.test(literal) ? "number" : literal;
}

/** Whether the fields that tell variants apart, such as type: "a", match. */
function sharesTag(a: Shape, b: Shape): boolean {
  if (a.kind !== "object" || b.kind !== "object") return false;
  return [...a.fields].some(([name, { shape }]) => {
    const other = b.fields.get(name)?.shape;
    if (shape.kind !== "leaf" || other?.kind !== "leaf") return false;
    return shape.text === other.text && baseOf(shape.text) !== shape.text;
  });
}
