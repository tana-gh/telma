/** A node of the syntax tree. Positions are character offsets in the original code. */
export type Node = { type: string; start: number; end: number; [key: string]: any };

export function childNodes(node: Node): Node[] {
  return Object.values(node).flatMap((v) =>
    (Array.isArray(v) ? v : [v]).filter((n) => n && typeof n === "object" && typeof n.type === "string"),
  );
}
