// Finding what state views, queries and conditions read.
import type { Node } from "../../compiler/ast.ts";
import { codeChildren, type Frame, isFunction, unwrap } from "../project.ts";
import type { Definitions } from "./definitions.ts";
import type { Flow, Reads } from "./types.ts";

export type ReadFinder = ReturnType<typeof createReads>;

export function createReads({ project, report, quote, apiCall, storeOf, routingOf, scenarioOf }: Definitions) {
  const keyless = new Map<string, Flow["keyless"][number]>();

  /** Adds the state that ask(source) reads. */
  function addReads(reads: Reads, source: Node, frame: Frame, stack: readonly Node[] = [], keyed = false): void {
    const call = apiCall(source, frame);
    switch (call?.name) {
      case "store":
      case "at":
        reads.stores.add(storeOf(source, frame)!);
        return;
      case "routes.current":
      case "routes.loading":
      case "routes.failed":
        reads.stores.add(routingOf(call));
        return;
      case "scenario": {
        const scenario = scenarioOf(source, frame)!;
        reads.scenarios.add(scenario);
        const location = project.locationOf(source);
        if (!keyed) keyless.set(`${location} ${scenario.name}`, { scenario, location });
        return;
      }
      case "maybe":
        keyed = call.args.length > 1;
        addReads(reads, call.args[0]!, call.frame, stack, keyed);
        return;
      case "isLocked":
      case "isEditable": {
        const target = storeOf(call.args[0]!, call.frame);
        if (target) (call.name === "isLocked" ? reads.locks : reads.editables).add(target);
        else report(source, `Cannot tell which store ${quote(source)} refers to`);
        return;
      }
      case "query": {
        if (stack.includes(call.node)) return;
        const compute = project.resolve(call.args[1]!, call.frame);
        if (compute.kind === "node" && isFunction(compute.node)) {
          const inner = new Map([...compute.frame, [compute.node, [{ role: "state" }, { role: "ask" }]]]);
          const owner = storeOf(call.args[0]!, call.frame);
          follow(compute.node, inner, {
            onState: () => owner && reads.stores.add(owner),
            onAsk: (node, frame) => addReads(reads, node, frame, [...stack, call.node]),
          });
          return;
        }
      }
    }
    report(source, `Cannot tell what ${quote(source)} reads`);
  }

  /** Checks everything inside views and queries, regardless of the order of calls. */
  function follow(
    fn: Node,
    frame: Frame,
    on: {
      onAsk: (source: Node, frame: Frame) => void;
      onSend?: (message: Node, frame: Frame) => void;
      onBind?: (store: Node, frame: Frame) => void;
      onState?: () => void;
    },
    stack: readonly Node[] = [],
  ): void {
    if (stack.includes(fn)) return;
    const roleOf = (node: Node) => {
      const value = project.resolve(node, frame);
      if (value.kind !== "role") return null;
      if (value.role === "view") return value.path[0] ?? "view";
      return value.role === "ask" || value.role === "state" ? value.role : null;
    };
    const visit = (node: Node): void => {
      node = unwrap(node);
      if (node.type.startsWith("TS")) return;
      if (node.type === "CallExpression") {
        const args = node.arguments as Node[];
        const role = roleOf(node.callee);
        if (role === "ask" || role === "emit") {
          if (role === "ask") on.onAsk(args[0]!, frame);
          else on.onSend?.(args[0]!, frame);
          args.forEach(visit);
          return;
        }
        const callee = project.resolve(node.callee, frame);
        if (callee.kind === "api" && callee.name === "bind") on.onBind?.(args[0]!, frame);
        const passes = args.some((arg) => arg.type !== "SpreadElement" && roleOf(arg));
        if (passes && callee.kind === "node" && isFunction(callee.node)) {
          if (args.some((arg) => roleOf(arg) === "state")) on.onState?.();
          const inner = project.enterCall(callee.node, callee.frame, node, frame);
          follow(callee.node, inner, on, [...stack, fn]);
          args.filter((arg) => !roleOf(arg)).forEach(visit);
          return;
        }
      }
      if (node.type === "VariableDeclarator") {
        if (!node.init) return;
        const role = roleOf(node.init);
        if (role === "state") on.onState?.();
        if (!role) visit(node.init);
        return;
      }
      if (node.type === "MemberExpression" && roleOf(node.object) === "view") return;
      if (node.type === "Property" && !node.computed) {
        visit(node.value);
        return;
      }
      if (node.type === "Identifier") {
        const role = roleOf(node);
        if (role === "state") on.onState?.();
        else if (role) report(node, `Cannot follow where ${quote(node)} is passed`);
        const call = role ? null : apiCall(node, frame);
        if (call?.name === "bind") on.onBind?.(call.args[0]!, call.frame);
        return;
      }
      if (isFunction(node)) visit(node.body);
      else codeChildren(node).forEach(visit);
    };
    visit(fn.body);
  }

  return { addReads, follow, keyless };
}

export const readsOf = (): Reads => ({
  stores: new Set(),
  scenarios: new Set(),
  locks: new Set(),
  editables: new Set(),
});
