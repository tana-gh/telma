// Following the paths through a handler: what it sends, where it moves, and under what condition.
import type { Node } from "../../compiler/ast.ts";
import { ALWAYS, assume, type Condition, either, type Fact } from "../condition.ts";
import { type Arg, codeChildren, type Frame, isFunction, isSimple, unwrap } from "../project.ts";
import { type Definitions, propertyOf } from "./definitions.ts";
import type { Message, Problem } from "./types.ts";

/** The state partway along one path. */
interface Path {
  readonly sends: readonly Message[];
  readonly to: string | null;
  readonly when: Condition;
  readonly done: null | "return" | "break" | "continue" | "throw";
}

/** A limit that keeps handlers with many branches from producing too many paths. */
const MAX_PATHS = 256;
const CONTEXT: Arg = { role: "context" };
const OTHER: Arg = { role: "other" };
/** When another scenario's lock refuses trySend. No condition is written on the side that isn't refused. */
const REFUSED: Fact = { yes: "refused", no: "not refused" };

export type Handlers = ReturnType<typeof createHandlers>;

export function createHandlers({ project, report, quote, stringOf, messagesOf, isHelper }: Definitions) {
  const unsettled = new Map<string, Problem>();

  /** Whether something like .to() follows. */
  function continues(call: Node): boolean {
    const parent = project.parentOf(call);
    return parent?.type === "MemberExpression" && parent.object === call;
  }

  function outcomesOf(handler: Node, frame: Frame, arg: Arg = CONTEXT): Path[] {
    const fn = project.resolve(handler, frame);
    if (fn.kind !== "node" || !isFunction(fn.node)) {
      report(handler, `Cannot follow the body of handler ${quote(handler)}`);
      return [];
    }
    const inner = new Map([...fn.frame, [fn.node, [arg, OTHER]]]);
    return execute(fn.node, inner, [{ sends: [], to: null, when: ALWAYS, done: null }], []).filter(
      (path) => path.done !== "throw",
    );
  }

  /** The paths after calling fn. */
  function execute(fn: Node, frame: Frame, paths: Path[], stack: readonly Node[]): Path[] {
    if (stack.includes(fn)) return paths;
    const inside = [...stack, fn];

    const merge = (...groups: Path[][]): Path[] => {
      const unique = new Map<string, Path>();
      for (const path of groups.flat()) {
        const key = JSON.stringify([path.done, path.to, path.sends.map((m) => m.location)]);
        const same = unique.get(key);
        unique.set(key, same ? { ...path, when: either(same.when, path.when) } : path);
      }
      if (unique.size > MAX_PATHS) report(fn, "Too many branches, so only some of them were checked");
      return [...unique.values()].slice(0, MAX_PATHS);
    };
    /** Advances only the paths still in progress. */
    const advance = (from: Path[], next: (live: Path[]) => Path[]): Path[] => {
      const live = from.filter((path) => path.done === null);
      return live.length === 0
        ? from
        : merge(
            from.filter((path) => path.done !== null),
            next(live),
          );
    };
    const finish = (from: Path[], done: Path["done"]) =>
      from.map((path) => (path.done === null ? { ...path, done } : path));
    const clear = (from: Path[], ...marks: Path["done"][]) =>
      merge(from.map((path) => (marks.includes(path.done) ? { ...path, done: null } : path)));

    const suppose = (from: Path[], fact: Fact, holds = true) =>
      from.map((path) => ({ ...path, when: assume(path.when, fact, holds) }));

    /** The paths where a condition is true, and those where it is false. */
    const branch = (test: Node, from: Path[]): [yes: Path[], no: Path[]] => {
      const tested = evaluate(test, from);
      const { fact, holds } = factOf(test);
      return [suppose(tested, fact, holds), suppose(tested, fact, !holds)];
    };

    const sourceOf = (node: Node) => project.sourceOf(unwrap(node), frame, isHelper);
    const operandOf = (node: Node) => (isSimple(unwrap(node)) ? sourceOf(node) : `(${sourceOf(node)})`);
    const equals = (left: string, right: string): Fact => ({
      yes: `${left} === ${right}`,
      no: `${left} !== ${right}`,
    });

    function factOf(test: Node): { fact: Fact; holds: boolean } {
      test = unwrap(test);
      if (test.type === "UnaryExpression" && test.operator === "!") {
        const { fact, holds } = factOf(test.argument);
        return { fact, holds: !holds };
      }
      if (test.type === "BinaryExpression" && /^[!=]==$/.test(test.operator)) {
        const fact = equals(operandOf(test.left), operandOf(test.right));
        return { fact, holds: test.operator === "===" };
      }
      const text = sourceOf(test);
      const compound = /^(LogicalExpression|ConditionalExpression|AssignmentExpression)$/.test(test.type);
      return {
        fact: { yes: compound ? `(${text})` : text, no: `!${operandOf(test)}` },
        holds: true,
      };
    }

    const contextOf = (node: Node) => {
      const value = project.resolve(node, frame);
      return value.kind === "role" && value.role === "context" ? value.path : null;
    };

    const evaluateAll = (nodes: readonly Node[], from: Path[]) => nodes.reduce((p, node) => evaluate(node, p), from);

    /** Places where $ itself may be written. */
    const allowContext = (node: Node | null, from: Path[]) =>
      !node || (unwrap(node).type === "Identifier" && contextOf(node)) ? from : evaluate(node, from);

    function evaluate(node: Node, from: Path[]): Path[] {
      node = unwrap(node);
      if (isFunction(node) || node.type.startsWith("TS")) return from;
      switch (node.type) {
        case "ConditionalExpression": {
          const [yes, no] = branch(node.test, from);
          return merge(allowContext(node.consequent, yes), allowContext(node.alternate, no));
        }
        case "LogicalExpression": {
          if (node.operator === "??") {
            const left = evaluate(node.left, from);
            const name = operandOf(node.left);
            const missing = { yes: `${name} == null`, no: `${name} != null` };
            return merge(suppose(left, missing, false), allowContext(node.right, suppose(left, missing)));
          }
          const [yes, no] = branch(node.left, from);
          const [skipped, continued] = node.operator === "&&" ? [no, yes] : [yes, no];
          return merge(skipped, allowContext(node.right, continued));
        }
        case "Identifier":
          if (contextOf(node)) report(node, `Cannot follow where ${quote(node)} is passed`);
          return from;
        case "MemberExpression": {
          const object = allowContext(node.object, from);
          return node.computed ? evaluate(node.property, object) : object;
        }
        case "Property":
          return evaluate(node.value, node.computed ? evaluate(node.key, from) : from);
        case "CallExpression":
        case "NewExpression":
          return invoke(node, from);
      }
      return evaluateAll(codeChildren(node), from);
    }

    /** For $.trySend(...).to(...).locked(handle), the path that wasn't refused and the paths through handle. */
    function invokeLocked(settled: Node, handle: Node, from: Path[]): Path[] {
      const accepted = evaluate(settled, from);
      const target = project.resolve(handle, frame);
      if (target.kind !== "node" || !isFunction(target.node)) {
        report(handle, `Cannot follow the body of handler ${quote(handle)}`);
        return accepted;
      }
      // It runs after everything back to the start of the handler is undone.
      const undone = suppose(from, REFUSED).map((path) => ({ ...path, sends: [], to: null }));
      const inner = new Map([...target.frame, [target.node, [CONTEXT]]]);
      return merge(accepted, execute(target.node, inner, undone, inside));
    }

    function invoke(node: Node, from: Path[]): Path[] {
      const args = node.arguments as Node[];
      const member = unwrap(node.callee);
      if (member.type === "MemberExpression" && propertyOf(member) === "locked" && args[0]) {
        const settled = unwrap(member.object);
        const path = settled.type === "CallExpression" && contextOf(settled.callee);
        if (path && (path[0] === "to" || path[0] === "stay")) return invokeLocked(settled, args[0], from);
      }
      const callee = project.resolve(node.callee, frame);
      let paths = allowContext(node.callee, from);

      if (callee.kind === "role" && callee.role === "context") {
        const [method] = callee.path;
        const sends = /^(trySend|send|sendOrSkip|emit)$/.test(method ?? "");
        paths = evaluateAll(sends ? args.slice(1) : args, paths);
        if (method === "trySend" && !continues(node)) {
          const location = project.locationOf(node);
          unsettled.set(location, { location, text: quote(node) });
        }
        if (sends && args[0]) {
          const messages = messagesOf(args[0], frame);
          if (messages.length === 0) return paths;
          return merge(...messages.map((m) => paths.map((path) => ({ ...path, sends: [...path.sends, m] }))));
        }
        if (method === "to" && args[0]) {
          return merge(...stepsOf(args[0]).map((to) => paths.map((path) => ({ ...path, to }))));
        }
        return paths;
      }

      const follows =
        callee.kind === "node" &&
        isFunction(callee.node) &&
        (args.some((arg) => arg.type !== "SpreadElement" && contextOf(arg)) ||
          // Functions defined inside a handler can use the outer $.
          project.functionsAround(callee.node).some((outer) => inside.includes(outer)));
      if (follows) {
        for (const arg of args) paths = allowContext(arg, paths);
        const target = project.enterCall(callee.node, callee.frame, node, frame);
        return execute(callee.node, target, paths, inside);
      }

      for (const arg of args) {
        const value = project.resolve(arg, frame);
        paths = evaluate(arg, paths);
        // A function passed to forEach and the like may or may not be called.
        if (
          value.kind === "node" &&
          isFunction(value.node) &&
          project.functionsAround(value.node).some((outer) => inside.includes(outer))
        ) {
          paths = merge(paths, execute(value.node, value.frame, paths, inside));
        }
      }
      return paths;
    }

    function stepsOf(node: Node): string[] {
      node = unwrap(node);
      if (node.type === "ConditionalExpression") {
        return [...stepsOf(node.consequent), ...stepsOf(node.alternate)];
      }
      const name = stringOf(node, frame);
      if (name !== null) return [name];
      report(node, `Unknown step to move to: ${quote(node)}`);
      return ["?"];
    }

    const runAll = (statements: readonly Node[], from: Path[]) =>
      statements.reduce((p, statement) => advance(p, (live) => run(statement, live)), from);

    function run(node: Node, from: Path[]): Path[] {
      switch (node.type) {
        case "BlockStatement":
          return runAll(node.body, from);
        case "VariableDeclaration":
          return (node.declarations as Node[]).reduce((p, { init }) => allowContext(init, p), from);
        case "ReturnStatement":
          return finish(allowContext(node.argument, from), "return");
        case "ThrowStatement":
          return finish(evaluate(node.argument, from), "throw");
        case "BreakStatement":
          return finish(from, "break");
        case "ContinueStatement":
          return finish(from, "continue");
        case "IfStatement": {
          const [yes, no] = branch(node.test, from);
          return merge(run(node.consequent, yes), node.alternate ? run(node.alternate, no) : no);
        }
        case "SwitchStatement": {
          const cases = node.cases as Node[];
          const tested = evaluate(node.discriminant, from);
          const facts = cases.map((c) => (c.test ? equals(operandOf(node.discriminant), operandOf(c.test)) : null));
          // When no case matches. If there is a default, it starts there.
          const rest = facts.reduce((p, fact) => (fact ? suppose(p, fact, false) : p), tested);
          const isFixed = (i: number) => unwrap(cases[i]!.test).type === "Literal";
          const enter = (i: number): Path[] => {
            const fact = facts[i];
            if (!fact) return rest;
            // Fixed values never overlap. With variables, the case written first wins.
            const earlier = facts.slice(0, i).filter((other, j) => other && !(isFixed(i) && isFixed(j))) as Fact[];
            return suppose(
              earlier.reduce((p, other) => suppose(p, other, false), tested),
              fact,
            );
          };
          const taken = cases.map((_, i) =>
            runAll(
              cases.slice(i).flatMap((c) => c.consequent),
              enter(i),
            ),
          );
          if (!facts.includes(null)) taken.push(rest);
          return clear(merge(...taken), "break");
        }
        case "ForStatement":
        case "ForInStatement":
        case "ForOfStatement":
        case "WhileStatement":
        case "DoWhileStatement": {
          const head = [node.init, node.right, node.test].filter(Boolean) as Node[];
          const before = head.reduce((p, n) => (n.type === "VariableDeclaration" ? run(n, p) : evaluate(n, p)), from);
          return clear(merge(before, run(node.body, before)), "break", "continue");
        }
        case "TryStatement": {
          const tried = run(node.block, from);
          const thrown = tried.map((path) => (path.done === "throw" ? { ...path, done: null } : path));
          const caught = node.handler
            ? merge(
                tried.filter((path) => path.done !== "throw"),
                advance(suppose(merge(from, thrown), { yes: "throws", no: "does not throw" }), (live) =>
                  run(node.handler.body, live),
                ),
              )
            : tried;
          if (!node.finalizer) return caught;
          // finally is run on every path.
          return merge(
            ...caught.map((path) =>
              run(node.finalizer, [{ ...path, done: null }]).map((after) =>
                after.done === null ? { ...after, done: path.done } : after,
              ),
            ),
          );
        }
        case "FunctionDeclaration":
        case "ClassDeclaration":
          return from;
      }
      return evaluateAll(codeChildren(node), from);
    }

    const { body } = fn;
    const after = body.type === "BlockStatement" ? run(body, paths) : allowContext(body, paths);
    return clear(after, "return");
  }

  return { outcomesOf, unsettled };
}
