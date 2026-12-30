import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve as resolvePath, sep } from "node:path";
import { parseSync } from "vite";
import { childNodes, type Node } from "../compiler/ast.ts";

/** Something passed as a function argument. role is what Telma passes, such as $ or ask. */
export type Arg =
  | { readonly role: string; readonly type?: Node | undefined }
  | { readonly node: Node; readonly frame: Frame };

/** The function being called, and its arguments. */
export type Frame = ReadonlyMap<Node, readonly Arg[]>;

/** What an expression stands for, as far as can be told without running it. */
export type Value =
  | { readonly kind: "node"; readonly node: Node; readonly frame: Frame }
  | { readonly kind: "api"; readonly name: string }
  | {
      readonly kind: "role";
      readonly role: string;
      readonly path: readonly string[];
      readonly type?: Node | undefined;
    }
  | { readonly kind: "unknown" };

type Binding =
  | { kind: "const"; init: Node; path: Path }
  | { kind: "function"; node: Node }
  | { kind: "param"; fn: Node; index: number; path: Path; type?: Node | undefined }
  | { kind: "import"; source: string; name: string }
  | { kind: "type"; node: Node }
  | { kind: "other" };

/** Names to follow through destructuring. null means it can't be followed. */
type Path = readonly string[] | null;

interface Module {
  readonly file: string;
  readonly source: string;
  readonly program: Node;
}

interface Scope {
  readonly module: Module;
  readonly parent: Scope | null;
  /** The function that created this scope. */
  readonly fn: Node | null;
  readonly names: Map<string, Binding>;
}

export const EMPTY: Frame = new Map();
const UNKNOWN: Value = { kind: "unknown" };
/** A limit that keeps circular definitions from being followed forever. */
const MAX_DEPTH = 60;

const TELMA = resolvePath(import.meta.dirname, "..");
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js"];
const CODE = /\.[cm]?[jt]sx?$/;

export const isFunction = (node: Node) =>
  /^(ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(node.type);

/** Removes parentheses and wrappers that only add types. */
export function unwrap(node: Node): Node {
  while (
    /^(TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|TSTypeAssertion|TSInstantiationExpression|ChainExpression|ParenthesizedExpression)$/.test(
      node.type,
    )
  ) {
    node = node.expression;
  }
  return node;
}

/** Whether an expression needs no parentheses with operators around it. */
export const isSimple = (node: Node) =>
  /^(Identifier|Literal|TemplateLiteral|MemberExpression|CallExpression|ChainExpression|ParenthesizedExpression)$/.test(
    node.type,
  );

/** Children that are code to be run. Types aren't included. */
export const codeChildren = (node: Node): Node[] =>
  childNodes(node)
    .map(unwrap)
    .filter((child) => !child.type.startsWith("TS"))
    .sort((a, b) => a.start - b.start);

export function propertyName(node: Node): string | null {
  if (node.computed) return typeof node.key?.value === "string" ? node.key.value : null;
  return node.key.name ?? String(node.key.value);
}

/** What is written in an array. Something may be left out, as in `[, a]`. */
export const itemsOf = (array: Node): Node[] => (array.elements as (Node | null)[]).filter((item) => item !== null);

/** The expressions a function returns. Functions inside it aren't included. */
export function returnsOf(fn: Node): Node[] {
  if (fn.body.type !== "BlockStatement") return [fn.body];
  const found: Node[] = [];
  const walk = (node: Node) => {
    if (isFunction(node)) return;
    if (node.type === "ReturnStatement") {
      if (node.argument) found.push(node.argument);
    } else codeChildren(node).forEach(walk);
  };
  walk(fn.body);
  return found;
}

/** Reads several files and follows what names refer to. */
export class Project {
  readonly modules = new Map<string, Module>();
  private readonly scopes = new WeakMap<Node, Scope>();
  private readonly parents = new WeakMap<Node, Node>();
  /** What defineRoutes returns has no code of its own, so each member gets a node that stands for it. */
  private readonly routeMembers = new Map<Node, Map<string, Node>>();

  constructor(files: readonly string[]) {
    files.forEach((file) => this.load(resolvePath(file)));
  }

  // ---- Positions ----

  parentOf(node: Node): Node | undefined {
    return this.parents.get(node);
  }

  fileOf(node: Node): string {
    return this.scopes.get(node)!.module.file;
  }

  textOf(node: Node): string {
    return this.scopes.get(node)!.module.source.slice(node.start, node.end);
  }

  /** "file:line", for display. */
  locationOf(node: Node): string {
    const { file, source } = this.scopes.get(node)!.module;
    return `${relative(process.cwd(), file)}:${source.slice(0, node.start).split("\n").length}`;
  }

  /** Returns the functions around node, starting from the innermost. */
  functionsAround(node: Node): Node[] {
    const found: Node[] = [];
    for (let scope = this.scopes.get(node) ?? null; scope; scope = scope.parent) {
      if (scope.fn && scope.fn !== node && !found.includes(scope.fn)) found.push(scope.fn);
    }
    return found;
  }

  /** Every node of the code that is run. */
  *nodes(): Generator<Node> {
    const walk = function* (node: Node): Generator<Node> {
      yield node;
      for (const child of codeChildren(node)) yield* walk(child);
    };
    for (const { program } of this.modules.values()) yield* walk(program);
  }

  /**
   * Writes an expression as seen from the caller. Arguments are replaced by the expressions passed in, and constants of
   * functions for which isHelper is true by their definitions, since a name alone could be mistaken for something else there.
   */
  sourceOf(node: Node, frame: Frame, isHelper: (fn: Node) => boolean, depth = 0): string {
    const replaced: { start: number; end: number; text: string }[] = [];
    const visit = (child: Node, parent: Node | null) => {
      if (child.type.startsWith("TS") && unwrap(child) === child) return;
      if (child.type === "Identifier") {
        const isName =
          (parent?.type === "MemberExpression" && parent.property === child && !parent.computed) ||
          (parent?.type === "Property" && (parent.shorthand || parent.key === child));
        const text = isName ? null : this.replacementOf(child, frame, isHelper, depth);
        if (text !== null) replaced.push({ start: child.start, end: child.end, text });
      } else childNodes(child).forEach((next) => visit(next, child));
    };
    visit(node, null);
    replaced.sort((a, b) => a.start - b.start);
    const { source } = this.scopes.get(node)!.module;
    let text = "";
    let position = node.start;
    for (const { start, end, text: inserted } of replaced) {
      text += source.slice(position, start) + inserted;
      position = end;
    }
    return (text + source.slice(position, node.end)).replace(/\s+/g, " ");
  }

  private replacementOf(node: Node, frame: Frame, isHelper: (fn: Node) => boolean, depth: number): string | null {
    const found = lookup(node.name, this.scopes.get(node)!);
    if (!found || depth > 5) return null;
    const [binding, scope] = found;
    let target: { node: Node; frame: Frame } | null = null;
    if (binding.kind === "param" && binding.path?.length === 0) {
      const value = this.resolve(node, frame);
      if (value.kind === "role" && value.role === "context") return value.path.length === 0 ? "$" : null;
      const arg = frame.get(binding.fn)?.[binding.index];
      if (arg && "node" in arg) target = arg;
    } else if (binding.kind === "const" && binding.path?.length === 0) {
      let owner: Scope | null = scope;
      while (owner && !owner.fn) owner = owner.parent;
      if (owner?.fn && isHelper(owner.fn)) target = { node: binding.init, frame };
    }
    if (!target || isFunction(unwrap(target.node))) return null;
    const text = this.sourceOf(target.node, target.frame, isHelper, depth + 1);
    return isSimple(target.node) ? text : `(${text})`;
  }

  // ---- Loading ----

  private load(file: string): void {
    if (this.modules.has(file)) return;
    const source = readFileSync(file, "utf8");
    const parsed = parseSync(file, source);
    if (parsed.errors[0]) throw new Error(`${file}: ${parsed.errors[0].message}`);
    const module: Module = { file, source, program: parsed.program as unknown as Node };
    this.modules.set(file, module);
    this.visit(module.program, { module, parent: null, fn: null, names: new Map() });
    for (const { source: from } of module.program.body as Node[]) {
      if (!from || isTelma(from.value, file)) continue;
      const target = locate(from.value, file);
      if (target) this.load(target);
    }
  }

  private visit(node: Node, scope: Scope): void {
    const inner = (fn: Node | null = null): Scope => ({
      module: scope.module,
      parent: scope,
      fn,
      names: new Map(),
    });
    switch (node.type) {
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        const own = inner(node);
        if (node.id) {
          const target = node.type === "FunctionDeclaration" ? scope : own;
          target.names.set(node.id.name, { kind: "function", node });
        }
        (node.params as Node[]).forEach((param, index) => {
          const target = param.type === "AssignmentPattern" ? param.left : param;
          const type = target.typeAnnotation?.typeAnnotation;
          bind(target, [], own, (path) => ({ kind: "param", fn: node, index, path, type }));
        });
        this.scopes.set(node, scope);
        for (const child of childNodes(node)) this.enter(child, node, own);
        return;
      }
      case "BlockStatement":
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "SwitchStatement":
      case "CatchClause":
        scope = inner();
        if (node.param) bind(node.param, null, scope, () => ({ kind: "other" }));
        break;
      case "VariableDeclaration":
        for (const { id, init } of node.declarations as Node[]) {
          bind(id, [], scope, (path) =>
            node.kind === "const" && init ? { kind: "const", init, path } : { kind: "other" },
          );
        }
        break;
      case "ClassDeclaration":
      case "TSEnumDeclaration":
        if (node.id) scope.names.set(node.id.name, { kind: "other" });
        break;
      case "TSTypeAliasDeclaration":
        scope.names.set(node.id.name, { kind: "type", node: node.typeAnnotation });
        break;
      case "TSInterfaceDeclaration":
        scope.names.set(node.id.name, { kind: "type", node });
        break;
      case "ImportDeclaration":
        for (const { type, local, imported } of node.specifiers as Node[]) {
          const name =
            type === "ImportNamespaceSpecifier"
              ? "*"
              : type === "ImportDefaultSpecifier"
                ? "default"
                : (imported.name ?? imported.value);
          scope.names.set(local.name, { kind: "import", source: node.source.value, name });
        }
        break;
    }
    this.scopes.set(node, scope);
    for (const child of childNodes(node)) this.enter(child, node, scope);
  }

  private enter(child: Node, parent: Node, scope: Scope): void {
    this.parents.set(child, parent);
    this.visit(child, scope);
  }

  // ---- Values ----

  /** Follows constants, imports, arguments and return values to find what an expression stands for. */
  resolve(node: Node, frame: Frame = EMPTY, depth = 0): Value {
    node = unwrap(node);
    if (depth > MAX_DEPTH) return UNKNOWN;
    switch (node.type) {
      case "Identifier":
      case "JSXIdentifier": {
        const binding = lookup(node.name, this.scopes.get(node)!);
        return binding ? this.valueOf(binding[0], binding[1], frame, depth + 1) : UNKNOWN;
      }
      case "MemberExpression": {
        const name = node.computed ? node.property.value : node.property.name;
        if (typeof name !== "string") return UNKNOWN;
        return this.member(this.resolve(node.object, frame, depth + 1), name, depth + 1);
      }
      case "CallExpression": {
        const callee = this.resolve(node.callee, frame, depth + 1);
        // What follows $.trySend() and the like can be used in the same way as $.
        if (callee.kind === "role" && callee.role === "context" && /^(trySend|send|emit)$/.test(callee.path[0] ?? "")) {
          return { ...callee, path: [] };
        }
        if (callee.kind !== "node" || !isFunction(callee.node)) break;
        const returned = returnsOf(callee.node);
        if (returned.length !== 1) return UNKNOWN;
        return this.resolve(returned[0]!, this.enterCall(callee.node, callee.frame, node, frame), depth + 1);
      }
    }
    return { kind: "node", node, frame };
  }

  /** Adds the arguments given when call calls fn. */
  enterCall(fn: Node, fnFrame: Frame, call: Node, callFrame: Frame): Frame {
    const args = (call.arguments as Node[]).map((node): Arg => ({ node, frame: callFrame }));
    return new Map([...fnFrame, [fn, args]]);
  }

  private valueOf(binding: Binding, scope: Scope, frame: Frame, depth: number): Value {
    if (depth > MAX_DEPTH) return UNKNOWN;
    switch (binding.kind) {
      case "function":
        return { kind: "node", node: binding.node, frame };
      case "const":
        return this.follow(this.resolve(binding.init, frame, depth), binding.path, depth);
      case "param": {
        const arg = frame.get(binding.fn)?.[binding.index];
        if (arg && "node" in arg) {
          return this.follow(this.resolve(arg.node, arg.frame, depth), binding.path, depth);
        }
        const type = arg ? arg.type : binding.type;
        if (!arg && !type) return UNKNOWN;
        const role = arg ? arg.role : "typed";
        const found = type && binding.path?.length === 0 ? this.valueOfType(type, depth) : null;
        return found ?? this.follow({ kind: "role", role, path: [], type }, binding.path, depth);
      }
      case "import": {
        const { file } = scope.module;
        if (isTelma(binding.source, file)) return { kind: "api", name: binding.name };
        const target = locate(binding.source, file);
        const module = target && this.modules.get(target);
        if (!module) return UNKNOWN;
        if (binding.name === "*") return { kind: "node", node: module.program, frame: EMPTY };
        return this.exported(module, binding.name, depth);
      }
      default:
        return UNKNOWN;
    }
  }

  private follow(value: Value, path: Path, depth: number): Value {
    if (!path) return UNKNOWN;
    return path.reduce((v, name) => this.member(v, name, depth), value);
  }

  private member(value: Value, name: string, depth: number): Value {
    if (value.kind === "role") {
      const type = value.type && this.memberType(value.type, name, depth);
      return (
        (type ? this.valueOfType(type, depth) : value.type && this.returnedMember(value.type, name, depth)) ?? {
          ...value,
          path: [...value.path, name],
          type,
        }
      );
    }
    if (value.kind === "api") return value.name === "*" ? { kind: "api", name } : UNKNOWN;
    if (value.kind !== "node") return UNKNOWN;
    if (value.node.type === "Program") {
      return this.exported(this.scopes.get(value.node)!.module, name, depth);
    }
    if (value.node.type === "CallExpression" && this.isApi(value.node.callee, "defineRoutes")) {
      return { kind: "node", node: this.routeMember(value.node, name), frame: EMPTY };
    }
    if (value.node.type !== "ObjectExpression") return UNKNOWN;
    // What is written later wins. If there is a spread along the way, look inside it too.
    for (const property of (value.node.properties as Node[]).toReversed()) {
      if (property.type === "SpreadElement") {
        const spread = this.member(this.resolve(property.argument, value.frame, depth + 1), name, depth + 1);
        if (spread.kind !== "unknown") return spread;
      } else if (propertyName(property) === name) {
        return this.resolve(property.value, value.frame, depth + 1);
      }
    }
    return UNKNOWN;
  }

  /** Stands for `routes.name`, where call is the `defineRoutes` that made the routes. */
  routeMember(call: Node, name: string): Node {
    const members = this.routeMembers.get(call) ?? new Map<string, Node>();
    this.routeMembers.set(call, members);
    let member = members.get(name);
    if (!member) {
      const { start, end } = call;
      member = { type: "RouteMember", start, end, name, call };
      members.set(name, member);
      this.scopes.set(member, this.scopes.get(call)!);
    }
    return member;
  }

  private exported(module: Module, name: string, depth: number): Value {
    const found = this.exportOf(module, name);
    if (!found) return UNKNOWN;
    return "node" in found
      ? this.resolve(found.node, EMPTY, depth + 1)
      : this.valueOf(found.binding, found.scope, EMPTY, depth + 1);
  }

  private exportOf(
    module: Module,
    name: string,
    seen = new Set<Module>(),
  ): { binding: Binding; scope: Scope } | { node: Node } | null {
    if (seen.has(module)) return null;
    seen.add(module);
    const scope = this.scopes.get(module.program)!;
    const statements = module.program.body as Node[];
    for (const statement of statements) {
      if (statement.type === "ExportDefaultDeclaration" && name === "default") {
        return { node: statement.declaration };
      }
      if (statement.type !== "ExportNamedDeclaration") continue;
      for (const { local, exported } of statement.specifiers as Node[]) {
        if ((exported.name ?? exported.value) !== name) continue;
        const from = local.name ?? local.value;
        const binding: Binding | undefined = statement.source
          ? { kind: "import", source: statement.source.value, name: from }
          : scope.names.get(from);
        return binding ? { binding, scope } : null;
      }
      const { declaration } = statement;
      const declares =
        declaration?.id?.name === name || (declaration?.type === "VariableDeclaration" && scope.names.has(name));
      if (declares) return { binding: scope.names.get(name)!, scope };
    }
    for (const statement of statements) {
      if (statement.type !== "ExportAllDeclaration") continue;
      const { value } = statement.source;
      if (isTelma(value, module.file)) {
        return { binding: { kind: "import", source: value, name }, scope };
      }
      const target = locate(value, module.file);
      const next = target && this.modules.get(target);
      const found = next ? this.exportOf(next, name, seen) : null;
      if (found) return found;
    }
    return null;
  }

  // ---- Types ----

  /** The declaration that a type name refers to. */
  private typeNamed(name: Node): Node | null {
    if (name.type !== "Identifier") return null;
    const found = lookup(name.name, this.scopes.get(name)!);
    if (!found) return null;
    let [binding, scope] = found;
    for (let i = 0; binding.kind === "import" && i < MAX_DEPTH; i++) {
      const target = locate(binding.source, scope.module.file);
      const module = target && this.modules.get(target);
      const next = module && this.exportOf(module, binding.name);
      if (!next || "node" in next) return null;
      ({ binding, scope } = next);
    }
    return binding.kind === "type" ? binding.node : null;
  }

  /** The value a type tells us about. For now, only ReturnType<typeof function> and Scenario<type>. */
  private valueOfType(type: Node, depth: number): Value | null {
    if (type.type !== "TSTypeReference" || depth > MAX_DEPTH) return null;
    const [first] = (type.typeArguments?.params ?? []) as Node[];
    const name = type.typeName.name;
    if (name === "ReturnType" && first?.type === "TSTypeQuery") {
      const fn = this.resolve(first.exprName, EMPTY, depth + 1);
      if (fn.kind !== "node" || !isFunction(fn.node)) return null;
      const returned = returnsOf(fn.node);
      return returned.length === 1 ? this.resolve(returned[0]!, fn.frame, depth + 1) : null;
    }
    if (name === "Scenario" && first?.type === "TSTypeReference") {
      const steps = this.typeNamed(first.typeName);
      if (!steps) return null;
      for (const node of this.nodes()) {
        if (node.type !== "CallExpression" || !this.isApi(node.callee, "scenario")) continue;
        const own = node.typeArguments?.params[0];
        if (own?.type === "TSTypeReference" && this.typeNamed(own.typeName) === steps) {
          return { kind: "node", node, frame: EMPTY };
        }
      }
      return null;
    }
    const alias = this.typeNamed(type.typeName);
    return alias ? this.valueOfType(alias, depth + 1) : null;
  }

  /** If a type contains ReturnType<typeof function>, the values held by the object it returns. */
  private returnedMember(type: Node, name: string, depth: number): Value | null {
    if (depth > MAX_DEPTH) return null;
    if (type.type === "TSIntersectionType") {
      for (const part of type.types as Node[]) {
        const found = this.returnedMember(part, name, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (type.type !== "TSTypeReference") return null;
    const [first] = (type.typeArguments?.params ?? []) as Node[];
    if (first && /^(Pick|Omit|Readonly|Partial|Required)$/.test(type.typeName.name)) {
      return this.returnedMember(first, name, depth + 1);
    }
    const alias = this.typeNamed(type.typeName);
    if (alias) return this.returnedMember(alias, name, depth + 1);
    const returned = this.valueOfType(type, depth + 1);
    const found = returned && this.member(returned, name, depth + 1);
    return found && found.kind !== "unknown" ? found : null;
  }

  private memberType(type: Node, name: string, depth: number): Node | undefined {
    if (depth > MAX_DEPTH) return undefined;
    switch (type.type) {
      case "TSTypeLiteral":
      case "TSInterfaceDeclaration": {
        const members = (type.members ?? type.body.body) as Node[];
        const own = members.find((m) => m.type === "TSPropertySignature" && propertyName(m) === name);
        return own?.typeAnnotation?.typeAnnotation;
      }
      case "TSIntersectionType":
        for (const part of type.types as Node[]) {
          const found = this.memberType(part, name, depth + 1);
          if (found) return found;
        }
        return undefined;
      case "TSTypeReference": {
        const [first] = (type.typeArguments?.params ?? []) as Node[];
        if (first && /^(Pick|Omit|Readonly|Partial|Required)$/.test(type.typeName.name)) {
          return this.memberType(first, name, depth + 1);
        }
        const alias = this.typeNamed(type.typeName);
        return alias ? this.memberType(alias, name, depth + 1) : undefined;
      }
    }
    return undefined;
  }

  isApi(callee: Node, name: string): boolean {
    const value = this.resolve(callee);
    return value.kind === "api" && value.name === name;
  }
}

/** Registers the names contained in a pattern. */
function bind(pattern: Node, path: Path, scope: Scope, make: (path: Path) => Binding): void {
  switch (pattern.type) {
    case "Identifier":
      scope.names.set(pattern.name, make(path));
      break;
    case "AssignmentPattern":
      bind(pattern.left, path, scope, make);
      break;
    case "RestElement":
      bind(pattern.argument, null, scope, make);
      break;
    case "ObjectPattern":
      for (const property of pattern.properties as Node[]) {
        if (property.type === "RestElement") bind(property, null, scope, make);
        else {
          const name = propertyName(property);
          bind(property.value, path && name !== null ? [...path, name] : null, scope, make);
        }
      }
      break;
    case "ArrayPattern":
      for (const element of pattern.elements as (Node | null)[]) {
        if (element) bind(element, null, scope, make);
      }
      break;
  }
}

function lookup(name: string, scope: Scope): [Binding, Scope] | null {
  for (let s: Scope | null = scope; s; s = s.parent) {
    const binding = s.names.get(name);
    if (binding) return [binding, s];
  }
  return null;
}

/** Whether it is imported from Telma itself. The examples in this repository also import it by relative path. */
function isTelma(source: string, from: string): boolean {
  if (source === "telmajs" || source.startsWith("telmajs/")) return true;
  const target = locate(source, from);
  return target !== null && target.startsWith(TELMA + sep);
}

function locate(source: string, from: string): string | null {
  if (!source.startsWith(".")) return null;
  const base = resolvePath(dirname(from), source);
  const candidates = [...EXTENSIONS.map((e) => base + e), base.replace(/\.js(x?)$/, ".ts$1")];
  return candidates.find((file) => CODE.test(file) && existsSync(file)) ?? null;
}
