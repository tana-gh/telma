import type { Node } from "../compiler/ast.ts";
import { createDefinitions } from "./flow/definitions.ts";
import { createHandlers } from "./flow/handlers.ts";
import { createReads } from "./flow/reads.ts";
import { createScenarios } from "./flow/scenarios.ts";
import type { Flow, Scenario, View } from "./flow/types.ts";
import { createViews } from "./flow/views.ts";
import { EMPTY, type Frame, itemsOf, Project, propertyName } from "./project.ts";

export type * from "./flow/types.ts";

/** Reads scenarios, messages and views from the code, without running it. */
export function analyze(files: readonly string[]): Flow {
  const project = new Project(files);
  const definitions = createDefinitions(project);
  const { unread, counted, unreadSteps, storeOf, messageOf, scenarioOf } = definitions;
  const handlers = createHandlers(definitions);
  const reads = createReads(definitions);
  const { readSteps } = createScenarios(definitions, handlers, reads);
  const { views, readView } = createViews(definitions, reads);

  const pageScenarios = new Set<Scenario>();
  /** Collects the scenarios in what createRouter receives, going down the tree of pages. */
  function readPages(contents: Node, frame: Frame, isTop = false): void {
    const value = project.resolve(contents, frame);
    if (value.kind !== "node" || value.node.type !== "ObjectExpression") {
      definitions.report(contents, `Cannot read the pages in ${definitions.quote(contents)}`);
      return;
    }
    for (const property of value.node.properties as Node[]) {
      const name = property.type === "Property" ? propertyName(property) : null;
      if (name === "children") {
        const children = project.resolve(property.value, value.frame);
        if (children.kind !== "node" || children.node.type !== "ObjectExpression")
          readPages(property.value, value.frame);
        else for (const child of children.node.properties as Node[]) readPages(child.value ?? child, children.frame);
      }
      if (name !== "scenarios") continue;
      const list = project.resolve(property.value, value.frame);
      if (list.kind !== "node" || list.node.type !== "ArrayExpression") {
        definitions.report(property, "scenarios can only be read when the array is written in place");
        continue;
      }
      for (const item of itemsOf(list.node)) {
        const scenario = scenarioOf(item, list.frame);
        // Those at the top run on every page.
        if (scenario && !isTop) pageScenarios.add(scenario);
        if (!scenario) definitions.report(item, `Cannot tell what scenario ${definitions.quote(item)} is`);
      }
    }
  }

  const nodes = [...project.nodes()];
  for (const node of nodes) {
    if (node.type !== "CallExpression") continue;
    const callee = project.resolve(node.callee);
    if (callee.kind !== "api") continue;
    storeOf(node, EMPTY);
    messageOf(node, EMPTY);
    scenarioOf(node, EMPTY);
    if (callee.name === "createRouter" && node.arguments[1]) readPages(node.arguments[1], EMPTY, true);
    if (callee.name === "view") readView({ name: "view", node, args: node.arguments, frame: EMPTY });
  }
  // Reading the steps of one scenario may find others.
  for (const { scenario, call } of unreadSteps) readSteps(scenario, call);

  const scenarios = [...scenarioOf.found.values()];
  for (const scenario of scenarios) {
    for (const step of scenario.steps) {
      for (const { on, sends } of step.edges) {
        for (const { senders } of sends) {
          const known = senders.some(
            (s) => s.kind === "scenario" && s.scenario === scenario && s.step === step.name && s.on === on,
          );
          if (!known) senders.push({ kind: "scenario", scenario, step: step.name, on });
        }
      }
    }
  }

  // Places that use a message other than by sending or waiting for it, such as app.trySend() and syncUrl().
  for (const node of nodes) {
    if (counted.has(node) || !isUse(node)) continue;
    const message = messageOf(node, EMPTY);
    if (!message) continue;
    let via: string | null = null;
    let view: View | undefined;
    for (let n = project.parentOf(node); n && !view; n = project.parentOf(n)) {
      if (n.type === "CallExpression") {
        via ??= project.textOf(n.callee);
        view = views.get(n);
      }
    }
    message.senders.push(
      view
        ? { kind: "view", view: view.name, passed: true }
        : { kind: "other", location: project.locationOf(node), via },
    );
  }

  /** Whether it is used as a value, rather than in a definition or an import. */
  function isUse(node: Node): boolean {
    if (node.type !== "Identifier" && node.type !== "MemberExpression") return false;
    const parent = project.parentOf(node);
    switch (parent?.type) {
      case "VariableDeclarator":
      case "ImportSpecifier":
      case "ExportSpecifier":
      case "ExportDefaultDeclaration":
        return false;
      case "MemberExpression":
        return parent.computed && parent.property === node;
      case "Property":
        // Defining something that groups messages doesn't count as using them.
        return parent.value === node && project.parentOf(project.parentOf(parent)!)?.type !== "VariableDeclarator";
    }
    return true;
  }

  return {
    scenarios,
    messages: [...messageOf.found.values()],
    pageScenarios,
    views: [...views.values()],
    unread: [...unread.values()],
    unsettled: [...handlers.unsettled.values()],
    keyless: [...reads.keyless.values()],
  };
}
