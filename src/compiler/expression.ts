// Expressions in {} that give a value.
import type { Node } from "./ast.ts";
import { CompileError } from "./error.ts";
import { outermostJsx } from "./jsx.ts";
import type { Chunk } from "./print.ts";

/** An expression that gives a hole its value. Branching or looping with JSX here couldn't follow changes, so it is an error. */
export function value(node: Node): Chunk[] {
  const [jsx] = outermostJsx(node);
  if (jsx) {
    throw new CompileError(
      "Elements cannot be written inside an expression in {}. Use <Show> or <Switch> to branch and <For> to repeat",
      jsx.start,
    );
  }
  return [{ start: node.start, end: node.end }];
}

/** An expression that is computed again when what it reads changes. */
export const compute = (node: Node): Chunk[] => ["() => (", ...value(node), ")"];
