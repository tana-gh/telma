// Finds the lines of code that define each step of a scenario.
import { parseSync } from "vite";

type Node = { type: string; start: number; end: number } & Record<string, any>;

export interface StepRange {
  scenario: string;
  step: string;
  /** Counted from 0. Both are included. */
  first: number;
  last: number;
}

/** The objects that list steps: the one passed to scenario, and those wrapped with during inside it. */
function stepsIn(node: Node | undefined): Node[] {
  switch (node?.type) {
    case "ArrowFunctionExpression":
      return stepsIn(node.body);
    case "ParenthesizedExpression":
      return stepsIn(node.expression);
    case "SpreadElement":
      return stepsIn(node.argument);
    case "CallExpression":
      return stepsIn(node.arguments[1]);
    case "ObjectExpression":
      return node.properties.flatMap((item: Node) => (item.type === "Property" ? [item] : stepsIn(item)));
    default:
      return [];
  }
}

export function findSteps(code: string): StepRange[] {
  const { program, errors } = parseSync("example.tsx", code);
  if (errors.length) throw new Error(`An example can't be parsed: ${errors[0]!.message}`);
  const lineAt = (position: number) => code.slice(0, position).split("\n").length - 1;
  const found: StepRange[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value !== "object" || !value) return;
    const node = value as Node;
    if (node.type === "CallExpression" && node.callee.name === "scenario") {
      for (const { key, start, end } of stepsIn(node.arguments[3])) {
        found.push({ scenario: node.arguments[0].value, step: key.name, first: lineAt(start), last: lineAt(end) });
      }
    }
    Object.values(node).forEach(visit);
  };
  visit(program.body);
  return found;
}
