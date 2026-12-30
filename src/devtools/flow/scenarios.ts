// Reading what each step of a scenario waits for.
import type { Node } from "../../compiler/ast.ts";
import { format } from "../condition.ts";
import { type Frame, isFunction, itemsOf, propertyName, returnsOf, unwrap } from "../project.ts";
import { type ApiCall, type Definitions, propertyOf } from "./definitions.ts";
import type { Handlers } from "./handlers.ts";
import { type ReadFinder, readsOf } from "./reads.ts";
import type { Message, Scenario, Step, Trigger } from "./types.ts";

/** The condition that both hold. */
function both(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return null;
  if (!a || !b) return a || b;
  const operand = (text: string) => (/\|\||\?/.test(text) ? `(${text})` : text);
  return `${operand(a)} && ${operand(b)}`;
}

export function createScenarios(
  { project, report, quote, apiCall, stringOf, storeOf, messagesOf, destinationOf, scenarioOf, isHelper }: Definitions,
  { outcomesOf }: Handlers,
  { addReads }: ReadFinder,
) {
  let groups = 0;

  function readSteps(scenario: Scenario, { node, args, frame }: ApiCall): void {
    const steps = args[3] && project.resolve(args[3], frame);
    if (steps?.kind !== "node") {
      report(node, `Cannot read the steps of scenario ${scenario.name}`);
      return;
    }
    if (isFunction(steps.node)) {
      const inner = new Map([...steps.frame, [steps.node, [{ role: "tools" }]]]);
      returnsOf(steps.node).forEach((object) => readObject(object, inner, null, []));
    } else readObject(steps.node, steps.frame, null, []);

    function readObject(
      object: Node,
      frame: Frame,
      group: number | null,
      shared: readonly { handler: Node; frame: Frame }[],
    ): void {
      const value = project.resolve(object, frame);
      if (value.kind === "node" && value.node.type === "CallExpression") {
        const callee = project.resolve(value.node.callee, value.frame);
        if (callee.kind === "role" && callee.role === "tools" && callee.path[0] === "during") {
          const [common, inner] = value.node.arguments as Node[];
          readObject(inner!, value.frame, ++groups, [...shared, { handler: common!, frame: value.frame }]);
          return;
        }
      }
      if (value.kind !== "node" || value.node.type !== "ObjectExpression") {
        report(object, `Cannot read the step definitions ${quote(object)}`);
        return;
      }
      for (const property of value.node.properties as Node[]) {
        if (property.type === "SpreadElement") {
          readObject(property.argument, value.frame, group, shared);
          continue;
        }
        const name = propertyName(property);
        if (name === null) {
          report(property.key, `Cannot tell what step name ${quote(property.key)} is`);
          continue;
        }
        const body = project.resolve(property.value, value.frame);
        const end = body.kind === "api" && body.name === "end";
        const step: Step = {
          name,
          end,
          group,
          runs: [],
          listens: [],
          goesTo: [],
          preloads: [],
          locks: new Set(),
          editables: new Set(),
          owns: new Set(),
          calls: [],
          edges: [],
        };
        scenario.steps.push(step);
        if (end) continue;
        for (const { handler, frame } of shared) readStep(step, handler, frame);
        readStep(step, property.value, value.frame);
      }
    }

    function readStep(step: Step, node: Node, frame: Frame): void {
      const fn = project.resolve(node, frame);
      if (fn.kind !== "node" || !isFunction(fn.node)) {
        report(node, `Cannot read the contents of step ${step.name}`);
        return;
      }
      for (const list of returnsOf(fn.node)) readWaits(step, list, fn.frame);
    }

    /** Reads everything a step waits for, including through branches and function calls. */
    function readWaits(step: Step, node: Node, frame: Frame): void {
      node = unwrap(node);
      switch (node.type) {
        case "ArrayExpression":
          for (const element of itemsOf(node)) {
            readWaits(step, element.type === "SpreadElement" ? element.argument : element, frame);
          }
          return;
        case "ConditionalExpression":
          readWaits(step, node.consequent, frame);
          readWaits(step, node.alternate, frame);
          return;
        case "CallExpression": {
          const member = unwrap(node.callee);
          if (member.type === "MemberExpression" && propertyOf(member) === "do") {
            const on = apiCall(member.object, frame);
            if (on?.name === "when") {
              readWhen(step, on, node.arguments[0], frame);
              return;
            }
          }
          const callee = project.resolve(node.callee, frame);
          if (callee.kind === "api") {
            readWait(step, { name: callee.name, node, args: node.arguments, frame });
            return;
          }
          if (callee.kind === "node" && isFunction(callee.node)) {
            const inner = project.enterCall(callee.node, callee.frame, node, frame);
            for (const returned of returnsOf(callee.node)) readWaits(step, returned, inner);
            return;
          }
          break;
        }
        case "Identifier":
        case "MemberExpression": {
          const value = project.resolve(node, frame);
          if (value.kind === "node" && value.node !== node) {
            readWaits(step, value.node, value.frame);
            return;
          }
        }
      }
      report(node, `Cannot read ${quote(node)}, which ${step.name} waits for`);
    }

    /**
     * test is the condition of when(source, test). null if it is too complex to read.
     * first is what is sent before the handler runs.
     */
    function addEdges(
      step: Step,
      on: Trigger,
      handler: Node,
      frame: Frame,
      test: string | null = "",
      first: readonly Message[] = [],
    ): void {
      for (const { to, sends, when } of outcomesOf(handler, frame)) {
        step.edges.push({ on, to, sends: [...first, ...sends], when: both(test, format(when)) });
      }
    }

    /** Reads when(...).do(handler). */
    function readWhen(step: Step, { node, args, frame }: ApiCall, handler: Node, handlerFrame: Frame): void {
      const [on, test] = args;
      if (test) {
        const reads = readsOf();
        addReads(reads, on!, frame);
        addEdges(step, { kind: "value", reads }, handler, handlerFrame, testOf(on!, test, frame));
        return;
      }
      const target = apiCall(on!, frame);
      if (target?.name === "elapsed" || target?.name === "reached") {
        const value = project.sourceOf(target.args[0]!, target.frame, isHelper);
        addEdges(step, { kind: target.name, value }, handler, handlerFrame);
        return;
      }
      if (target?.name === "unlocked") {
        const store = storeOf(target.args[0]!, target.frame);
        if (store) addEdges(step, { kind: "unlocked", store }, handler, handlerFrame);
        else report(node, `Cannot tell which store ${quote(node)} refers to`);
        return;
      }
      for (const message of messagesOf(on!, frame)) {
        addEdges(step, { kind: "event", message }, handler, handlerFrame);
      }
    }

    /** Writes a condition with the name of what it reads: (t) => t >= 10 becomes total >= 10. */
    function testOf(source: Node, test: Node, frame: Frame): string | null {
      const fn = project.resolve(test, frame);
      if (fn.kind !== "node" || !isFunction(fn.node)) {
        return `${project.textOf(test)}(${project.textOf(source)})`;
      }
      if (fn.node.body.type === "BlockStatement") {
        return unwrap(test).type === "Identifier" ? `${project.textOf(test)}(${project.textOf(source)})` : null;
      }
      const inner: Frame = new Map([...fn.frame, [fn.node, [{ node: source, frame }]]]);
      return project.sourceOf(unwrap(fn.node.body), inner, isHelper);
    }

    function readWait(step: Step, call: ApiCall): void {
      const { name, node, args, frame } = call;
      const add = (on: Trigger, handler: Node, frame: Frame) => addEdges(step, on, handler, frame);
      const store = () => {
        const found = args[0] ? storeOf(args[0], frame) : null;
        if (!found) report(node, `Cannot tell which store ${quote(node)} refers to`);
        return found;
      };
      const handlersOf = (object: Node | undefined): [string, Node, Frame][] => {
        const value = object && project.resolve(object, frame);
        if (value?.kind !== "node" || value.node.type !== "ObjectExpression") {
          report(node, `Cannot read what happens after ${name} finishes`);
          return [];
        }
        return (value.node.properties as Node[]).flatMap((property): [string, Node, Frame][] => {
          const key = property.type === "Property" ? propertyName(property) : null;
          if (key !== null) return [[key, property.value, value.frame]];
          report(property, `Cannot read ${quote(property)}, which handles the end of ${name}`);
          return [];
        });
      };
      /** The same name as in the history, if it can be told. */
      const taskOf = (node: Node): string => {
        const given = apiCall(node, frame);
        const named = given?.name === "service" ? stringOf(given.args[0], given.frame) : null;
        if (named !== null) return named;
        const target = unwrap(node);
        if (isFunction(target)) return name;
        return target.property?.name ?? target.name ?? project.textOf(target);
      };
      switch (name) {
        case "onEnter":
          add({ kind: "enter" }, args[0]!, frame);
          return;
        case "run": {
          const task = taskOf(args[0]!);
          step.runs.push(task);
          for (const [key, handler, inner] of handlersOf(args[2])) {
            if (key === "onRestore" && stringOf(handler, inner) === "rerun") continue;
            const outcome = key === "onRestore" ? "restore" : (key as "ok" | "fail");
            add({ kind: "run", task, outcome }, handler, inner);
          }
          return;
        }
        case "preload":
          step.preloads.push(destinationOf(args[0]!, frame).name);
          return;
        case "goTo": {
          const { name: page, navigate: navigateOf } = destinationOf(args[0]!, frame);
          const navigate = navigateOf();
          if (!navigate) report(node, `Cannot tell which routes ${quote(node)} belongs to`);
          step.goesTo.push(page);
          for (const [key, handler, inner] of handlersOf(args[1])) {
            const outcome = key as "ok" | "fail";
            // The move itself comes before what ok sends.
            const first = outcome === "ok" && navigate ? [navigate] : [];
            addEdges(step, { kind: "goTo", page, outcome }, handler, inner, "", first);
          }
          return;
        }
        case "listen": {
          const source = taskOf(args[0]!);
          step.listens.push(source);
          for (const [key, handler, inner] of handlersOf(args[2])) {
            add({ kind: "listen", source, outcome: key as "next" | "fail" }, handler, inner);
          }
          return;
        }
        case "lock": {
          const target = store();
          if (target) step.locks.add(target);
          return;
        }
        case "editable": {
          const target = store();
          if (target) step.editables.add(target);
          return;
        }
        case "own": {
          const target = store();
          if (!target) return;
          step.owns.add(target);
          scenario.owner?.children.add(target);
          return;
        }
        case "callEach":
        case "call": {
          const target = scenarioOf(args[0]!, frame);
          const callee = call.name;
          const name = target?.name ?? project.textOf(args[0]!);
          if (!target) report(args[0]!, `Cannot tell what scenario ${quote(args[0]!)} is`);
          const isEach = callee === "callEach";
          const items = isEach ? readsOf() : null;
          if (items) addReads(items, args[1]!, frame);
          step.calls.push({ scenario: target, name, items });
          if (isEach) return;
          for (const [exit, handler, inner] of handlersOf(args.at(-1))) {
            add({ kind: "call", scenario: target, name, exit }, handler, inner);
          }
          return;
        }
      }
      report(node, `Cannot read ${quote(node)}, which ${step.name} waits for`);
    }
  }

  return { readSteps };
}
