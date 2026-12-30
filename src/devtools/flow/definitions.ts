// Finding what stores, messages and scenarios the expressions in the code stand for.
import type { Node } from "../../compiler/ast.ts";
import { EMPTY, type Frame, itemsOf, Project, propertyName, unwrap, type Value } from "../project.ts";
import { ROUTING } from "../../runtime/paths.ts";
import type { Message, Problem, Scenario, Store } from "./types.ts";

export interface ApiCall {
  readonly name: string;
  readonly node: Node;
  readonly args: readonly Node[];
  readonly frame: Frame;
}

export type Definitions = ReturnType<typeof createDefinitions>;

export function createDefinitions(project: Project) {
  const unread = new Map<string, Problem>();
  /** Message expressions already counted as being sent or waited for. */
  const counted = new Set<Node>();

  const report = (node: Node, text: string) => {
    const location = project.locationOf(node);
    unread.set(`${location} ${text}`, { location, text });
  };
  const quote = (node: Node) => {
    const text = project.textOf(node).replace(/\s+/g, " ");
    return `\`${text.length > 60 ? `${text.slice(0, 60)}…` : text}\``;
  };

  function apiCallOf(value: Value): ApiCall | null {
    if (value.kind === "node" && value.node.type === "RouteMember") {
      return { name: `routes.${value.node.name}`, node: value.node, args: [], frame: value.frame };
    }
    if (value.kind !== "node" || value.node.type !== "CallExpression") return null;
    const callee = project.resolve(value.node.callee, value.frame);
    if (callee.kind !== "api") return null;
    return { name: callee.name, node: value.node, args: value.node.arguments, frame: value.frame };
  }
  const apiCall = (node: Node, frame: Frame) => apiCallOf(project.resolve(node, frame));

  /** For at(definition, key), the definition. Which key it is doesn't matter. */
  function definitionOf(node: Node, frame: Frame): ApiCall | null {
    const call = apiCall(node, frame);
    if (call?.name !== "at" || !call.args[0]) return call;
    counted.add(unwrap(call.args[0]));
    return definitionOf(call.args[0], call.frame);
  }

  function stringOf(node: Node | undefined, frame: Frame): string | null {
    if (!node) return null;
    const value = project.resolve(node, frame);
    if (value.kind !== "node") return null;
    const { node: n } = value;
    if (n.type === "Literal" && typeof n.value === "string") return n.value;
    return n.type === "TemplateLiteral" && n.expressions.length === 0 ? n.quasis[0].value.cooked : null;
  }

  const memo = <T>(names: readonly string[], create: (call: ApiCall, name: string) => T) => {
    const found = new Map<Node, T>();
    const of = (node: Node, frame: Frame): T | null => {
      const call = definitionOf(node, frame);
      if (!call || !names.includes(call.name)) return null;
      let entity = found.get(call.node);
      if (!entity) {
        const [first] = call.args;
        const name = stringOf(first, call.frame) ?? (first ? project.textOf(first) : "?");
        found.set(call.node, (entity = create(call, name)));
      }
      return entity;
    };
    return Object.assign(of, { found });
  };

  const storeOf = memo(["store", "storeEach"], ({ name: api, args, frame }, name): Store => {
    const children = new Set<Store>();
    const config = args[1] && project.resolve(args[1], frame);
    if (config?.kind === "node" && config.node.type === "ObjectExpression") {
      const list = (config.node.properties as Node[]).find(
        (p) => p.type === "Property" && propertyName(p) === "children",
      );
      const array = list && project.resolve(list.value, config.frame);
      if (array?.kind === "node" && array.node.type === "ArrayExpression") {
        for (const child of itemsOf(array.node)) {
          const store = storeOf(child, array.frame);
          if (store) children.add(store);
          else report(child, `Cannot tell what child store ${quote(child)} is`);
        }
      } else if (list) report(list, "children can only be read when the array is written in place");
    }
    return { name, each: api === "storeEach", children };
  });

  const routingStores = new Map<Node, Store>();
  /** Where the router keeps the current page, for something read from what defineRoutes returned. */
  function routingOf({ node: { call } }: ApiCall): Store {
    let found = routingStores.get(call);
    if (!found) routingStores.set(call, (found = { name: ROUTING, each: false, children: new Set() }));
    return found;
  }

  const ROUTE_MESSAGES = ["Navigate", "NavigateRequested", "Navigated", "NavigateFailed"];
  const messageOf = memo(
    ["command", "event", ...ROUTE_MESSAGES.map((name) => `routes.${name}`)],
    (call, name): Message => {
      const location = project.locationOf(call.node);
      if (call.node.type !== "RouteMember") {
        const owner = call.name === "command" ? storeOf(call.args[1]!, call.frame) : null;
        return { kind: call.name as Message["kind"], name, location, owner, senders: [] };
      }
      const own: string = call.node.name;
      return {
        kind: own === "Navigate" ? "command" : "event",
        name: own,
        location,
        // A request changes the page too, if no scenario waits for it.
        owner: own === "Navigated" || own === "NavigateFailed" ? null : routingOf(call),
        senders: [{ kind: "router" }],
      };
    },
  );

  /** What goTo sends to move to a page, and the name of the page. */
  function destinationOf(page: Node, frame: Frame): { name: string; navigate: () => Message | null } {
    const value = project.resolve(page, frame);
    let routes: Node | undefined;
    let name = project.textOf(page);
    if (value.kind === "node" && value.node.type === "CallExpression") {
      const callee = project.resolve(value.node.callee, value.frame);
      if (callee.kind === "node" && callee.node.type === "RouteMember") {
        routes = callee.node.call;
        name = stringOf(value.node.arguments[0], value.frame) ?? name;
      }
    }
    // A page that was handed over doesn't tell which routes it is of, but there is hardly ever more than one.
    routes ??= [...project.nodes()].find(
      (node) => node.type === "CallExpression" && project.isApi(node.callee, "defineRoutes"),
    );
    return { name, navigate: () => (routes ? messageOf(project.routeMember(routes, "Navigate"), EMPTY) : null) };
  }

  /** Scenarios that were found, but whose steps haven't been read yet. */
  const unreadSteps: { readonly scenario: Scenario; readonly call: ApiCall }[] = [];
  const scenarioOf = memo(["scenario"], (call, name): Scenario => {
    const [, owner, start] = call.args;
    const scenario: Scenario = {
      name,
      location: project.locationOf(call.node),
      owner: owner ? storeOf(owner, call.frame) : null,
      start: stringOf(start, call.frame),
      steps: [],
    };
    unreadSteps.push({ scenario, call });
    return scenario;
  });

  /** Returns every message an expression can stand for, including its branches. */
  function messagesOf(node: Node, frame: Frame): Message[] {
    node = unwrap(node);
    if (node.type === "ConditionalExpression") {
      return [...messagesOf(node.consequent, frame), ...messagesOf(node.alternate, frame)];
    }
    counted.add(node);
    const message = messageOf(node, frame);
    if (!message) report(node, `Cannot tell what message ${quote(node)} is`);
    return message ? [message] : [];
  }

  /** Whether a function is written outside the scenario's definition. */
  function isHelper(fn: Node): boolean {
    for (let n = project.parentOf(fn); n; n = project.parentOf(n)) {
      if (n.type === "CallExpression" && project.isApi(n.callee, "scenario")) return false;
    }
    return true;
  }

  return {
    project,
    unread,
    counted,
    unreadSteps,
    report,
    quote,
    apiCall,
    stringOf,
    storeOf,
    routingOf,
    messageOf,
    messagesOf,
    destinationOf,
    scenarioOf,
    isHelper,
  };
}

/** The name in something like $.to. */
export const propertyOf = (member: Node): string | null => (member.computed ? null : (member.property.name ?? null));
