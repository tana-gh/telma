import {
  API,
  ElementFlags,
  SymbolFlags,
  TypeFlags,
  type Checker,
  type Symbol as TsSymbol,
  type Type,
} from "typescript/sync";
import type { Node as TsNode, SourceFile } from "typescript/ast";
import type { Node } from "../compiler/ast.ts";
import type { Problem } from "./flow.ts";
import { Project, propertyName } from "./project.ts";
import { flatten, leaf, oneOf, SECRET, UNKNOWN, type ObjectShape, type Shape } from "./shape.ts";

/** The current definition of one thing that goes into saved data. */
export interface Definition {
  readonly kind: "store" | "scenario";
  readonly name: string;
  readonly location: string;
  /** The state of a store. For a scenario, the union of its positions { step, data }. */
  readonly shape: Shape;
  /** The shape each conversion in migrate receives. The length is the version number. */
  readonly migrations: readonly Shape[];
}

export interface Saved {
  readonly definitions: Definition[];
  /** Things whose shape can't be determined, so they can be neither recorded nor compared. */
  readonly errors: Problem[];
  /** Things that can be recorded, but only partly compared. */
  readonly notices: Problem[];
}

/** How deep types may be nested. Stops at types that expand forever. */
const MAX_DEPTH = 40;

/** Reads the shapes that the stores and scenarios in files save. TypeScript works out the types. */
export function readSaved(files: readonly string[]): Saved {
  const project = new Project(files);
  const definitions: Definition[] = [];
  const errors: Problem[] = [];
  const notices: Problem[] = [];

  const calls = [...project.nodes()].flatMap((node) => {
    if (node.type !== "CallExpression") return [];
    const kind = (["store", "storeEach", "scenario"] as const).find((name) => project.isApi(node.callee, name));
    if (!kind) return [];
    // Distinguish it from an ordinary store of the same name.
    return kind === "storeEach" ? [{ node, kind: "store" as const, suffix: "[]" }] : [{ node, kind, suffix: "" }];
  });
  if (calls.length === 0) return { definitions, errors, notices };

  const paths = [...new Set(calls.map(({ node }) => project.fileOf(node)))];
  const api = new API({ cwd: process.cwd() });
  try {
    const snapshot = api.createSnapshot({ openFiles: paths });
    const sources = new Map(
      paths.map((path) => {
        const owner = snapshot.getDefaultProjectForFile(path);
        const source = owner?.program.getSourceFile(path);
        if (!owner || !source) throw new Error(`TypeScript could not load ${path}`);
        const { strict, strictNullChecks = strict } = owner.program.getCompilerOptions();
        if (strictNullChecks === false) {
          throw new Error(
            `strictNullChecks is off in the tsconfig.json for ${path}. null cannot be told apart without it, so this cannot be checked`,
          );
        }
        return [path, { checker: owner.checker, nodes: nodesByRange(source) }] as const;
      }),
    );

    for (const { node, kind, suffix } of calls) {
      const location = project.locationOf(node);
      const { checker, nodes } = sources.get(project.fileOf(node))!;
      const typeOf = (node: Node) => {
        const found = nodes.get(`${node.start}:${node.end}`);
        if (!found) throw new Error(`Cannot find the type at ${location}`);
        return checker.getTypeAtLocation(found);
      };

      const label = kind === "store" ? "Store" : "Scenario";
      const given = stringOf(project, node.arguments[0]);
      if (given === null) {
        notices.push({ location, text: `${label} was not checked because its name is not a string written in place` });
        continue;
      }
      const name = given + suffix;
      const what = `${label} \`${name}\``;
      const migrations = migrationsOf(project, node, kind);
      if (!migrations) {
        errors.push({ location, text: `${what}: write the migrate array in place` });
        continue;
      }
      const type = checker.getPropertiesOfType(typeOf(node)).find((p) => p.name.startsWith("__@valueType@"));
      if (!type) {
        errors.push({ location, text: `${what}: its type is unknown. Check for type errors` });
        continue;
      }
      const report = (path: string, text: string, fatal: boolean) =>
        (fatal ? errors : notices).push({ location, text: `${what}${path && ` at \`${path}\``}: ${text}` });
      const ignore = () => {};
      definitions.push({
        kind,
        name,
        location,
        shape: shapeOf(checker, checker.getTypeOfSymbol(type), report),
        migrations: migrations.map((migration) => {
          const [parameter] = typeOf(migration).getCallSignatures()[0]?.getParameters() ?? [];
          return parameter ? shapeOf(checker, checker.getTypeOfSymbol(parameter), ignore) : UNKNOWN;
        }),
      });
    }
  } finally {
    api.close();
  }
  return { definitions, errors, notices };
}

/** Makes expressions findable by position. Where several cover the same range, prefers the innermost. */
function nodesByRange(source: SourceFile): Map<string, TsNode> {
  const found = new Map<string, TsNode>();
  const visit = (node: TsNode): void => {
    found.set(`${node.getStart(source)}:${node.end}`, node);
    node.forEachChild(visit);
  };
  visit(source);
  return found;
}

function stringOf(project: Project, node: Node | undefined): string | null {
  const value = node && project.resolve(node);
  return value?.kind === "node" && value.node.type === "Literal" && typeof value.node.value === "string"
    ? value.node.value
    : null;
}

/** The function expressions listed in migrate. null if their number isn't fixed. */
function migrationsOf(project: Project, call: Node, kind: Definition["kind"]): Node[] | null {
  const options: Node | undefined = call.arguments[kind === "store" ? 1 : 4];
  if (!options) return [];
  const object = project.resolve(options);
  if (object.kind !== "node" || object.node.type !== "ObjectExpression") return null;
  const properties = object.node.properties as Node[];
  if (properties.some((p) => p.type !== "Property")) return null;
  const migrate = properties.find((p) => propertyName(p) === "migrate");
  if (!migrate) return [];
  const list = project.resolve(migrate.value);
  if (list.kind !== "node" || list.node.type !== "ArrayExpression") return null;
  // For a list written in another file, types would have to be looked up in that file.
  if (project.fileOf(list.node) !== project.fileOf(call)) return null;
  const elements = list.node.elements as (Node | null)[];
  return elements.every((e) => e !== null && e.type !== "SpreadElement") ? (elements as Node[]) : null;
}

// ---- From types to shapes ----

type Report = (path: string, text: string, fatal: boolean) => void;

function shapeOf(checker: Checker, root: Type, report: Report): Shape {
  /** Also holds shapes still being built. Coming back to the same type returns the same one, making a cycle. */
  const made = new Map<number, Shape>();

  const unknown = (type: Type, path: string, why: string): Shape => {
    report(path, `\`${checker.typeToString(type)}\` ${why}`, false);
    return UNKNOWN;
  };

  const read = (type: Type, path: string, depth: number): Shape => {
    const known = made.get(type.id);
    if (known) return known;
    if (type.isErrorType()) {
      report(path, "the type is unknown. Check for type errors", true);
      return UNKNOWN;
    }
    const { flags } = type;
    if (flags & (TypeFlags.Any | TypeFlags.Unknown | TypeFlags.NonPrimitive)) {
      return unknown(type, path, "has no definite contents, so changes to it go unnoticed");
    }
    if (type.isLiteralType()) {
      return leaf(typeof type.value === "string" ? JSON.stringify(type.value) : String(type.value));
    }
    if (flags & TypeFlags.String) return leaf("string");
    if (flags & TypeFlags.Number) return leaf("number");
    if (flags & TypeFlags.Null) return leaf("null");
    if (flags & (TypeFlags.Undefined | TypeFlags.Void)) return leaf("undefined");
    if (flags & TypeFlags.Boolean) return leaf("boolean");
    if (flags & TypeFlags.Never) return { kind: "union", members: [] };
    if (flags & (TypeFlags.TemplateLiteral | TypeFlags.StringMapping)) {
      return leaf(checker.typeToString(type));
    }
    if (depth > MAX_DEPTH) return unknown(type, path, "is nested too deeply, so only part of it was checked");

    if (type.isUnionType()) {
      const shape: Shape = { kind: "union", members: [] };
      made.set(type.id, shape);
      shape.members = flatten(type.getTypes().map((member) => read(member, path, depth + 1)));
      return shape;
    }
    if (type.isIntersectionType()) {
      // Markers like the one in string & { __brand: "Id" } don't exist in the actual value.
      const primitive = type.getTypes().find((part) => !(part.flags & TypeFlags.Object));
      if (primitive) return read(primitive, path, depth);
    } else if (!(flags & TypeFlags.Object)) {
      return unknown(type, path, "does not resolve to a concrete type, so changes to it go unnoticed");
    }

    if (type.isObjectType() && type.isTupleType()) {
      const shape: Shape = { kind: "tuple", items: [] };
      made.set(type.id, shape);
      const { elementFlags } = type.getTarget();
      checker.getTypeArguments(type).forEach((item, i) => {
        const mode =
          elementFlags[i]! & ElementFlags.Variable ? "..." : elementFlags[i]! & ElementFlags.Optional ? "?" : "";
        const parts = (item.isUnionType() ? item.getTypes() : [item]).filter(
          (part) => mode !== "?" || !(part.flags & TypeFlags.Undefined),
        );
        const at = `${path}[${i}]`;
        shape.items.push({
          shape: mode === "?" ? oneOf(parts.map((part) => read(part, at, depth + 1))) : read(item, at, depth + 1),
          mode,
        });
      });
      return shape;
    }
    if (checker.isArrayType(type)) {
      const shape: Shape = { kind: "array", item: UNKNOWN };
      made.set(type.id, shape);
      shape.item = read(checker.getTypeArguments(type as never)[0]!, `${path}[]`, depth + 1);
      return shape;
    }

    const properties = checker.getPropertiesOfType(type);
    if (properties.some((p) => p.name.startsWith("__@secretType@"))) return SECRET;
    const named = properties.filter((p) => !p.name.startsWith("__@"));
    const types = new Map<TsSymbol, Type>(named.map((p) => [p, checker.getTypeOfSymbol(p)]));
    const isFunction = (type: Type) => type.getCallSignatures().length > 0;
    if (isFunction(type) || [...types.values()].some(isFunction)) {
      return unknown(type, path, "contains a function, so it cannot be saved");
    }

    const shape: ObjectShape = { kind: "object", fields: new Map(), rest: null };
    made.set(type.id, shape);
    for (const [property, type] of types) {
      const parts = type.isUnionType() ? type.getTypes() : [type];
      const present = parts.filter((part) => !(part.flags & TypeFlags.Undefined));
      const optional = present.length < parts.length;
      const at = path ? `${path}.${property.name}` : property.name;
      shape.fields.set(property.name, {
        shape: optional ? oneOf(present.map((part) => read(part, at, depth + 1))) : read(type, at, depth + 1),
        optional: optional || (property.flags & SymbolFlags.Optional) !== 0,
      });
    }
    const [index] = checker.getIndexInfosOfType(type);
    if (index) shape.rest = read(index.valueType, `${path}[]`, depth + 1);
    return shape;
  };

  return read(root, "", 0);
}
