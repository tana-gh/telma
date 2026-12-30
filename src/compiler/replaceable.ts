// Which files can be replaced in place during development.
import type { Node } from "./ast.ts";

/**
 * If reloading the file is enough to replace it, returns the names of the views in it, and the place of the view in
 * `export default view(...)`, which has no name.
 * Stores and events become different ones when recreated, and files that do something on load would do it twice.
 */
export function replaceableViews(
  program: Node,
): { views: string[]; exported: string[]; unnamed: { start: number; end: number } | null } | null {
  const makers = new Set<string>();
  const views: string[] = [];
  const exported: string[] = [];
  let unnamed: Node | null = null;
  const isView = (node: Node | null) => node?.type === "CallExpression" && makers.has(node.callee.name);
  /** If all of them are views, returns their names. */
  const viewsIn = (declaration: Node): string[] | null => {
    const names = (declaration.declarations as Node[]).map(({ id, init }) =>
      isView(init) && id.type === "Identifier" ? (id.name as string) : null,
    );
    views.push(...names.filter((name) => name !== null));
    return names.every((name) => name !== null) ? (names as string[]) : null;
  };
  for (const statement of program.body as Node[]) {
    if (statement.type.startsWith("TS") || statement.exportKind === "type") continue;
    switch (statement.type) {
      case "ImportDeclaration":
        if (statement.importKind === "type") break;
        for (const specifier of statement.specifiers as Node[]) {
          if (specifier.importKind === "type") continue;
          const name = specifier.imported?.name;
          if (statement.source.value === "telmajs/dom" && name === "view") makers.add(specifier.local.name);
          if (statement.source.value === "telmajs" && /^(store|scenario|command|event)$/.test(name ?? "event")) {
            return null;
          }
        }
        break;
      case "VariableDeclaration":
        viewsIn(statement);
        break;
      case "FunctionDeclaration":
      case "ClassDeclaration":
        break;
      case "ExportNamedDeclaration": {
        const { declaration } = statement;
        if (statement.source) return null;
        if (declaration?.type.startsWith("TS")) break;
        const names = declaration
          ? declaration.type === "VariableDeclaration" && viewsIn(declaration)
          : (statement.specifiers as Node[]).flatMap((s) => (s.exportKind === "type" ? [] : [s.local.name]));
        if (!names) return null;
        exported.push(...names);
        break;
      }
      case "ExportDefaultDeclaration":
        if (isView(statement.declaration)) unnamed = statement;
        else if (statement.declaration.type === "Identifier") exported.push(statement.declaration.name);
        else return null;
        break;
      default:
        return null;
    }
  }
  if (!exported.every((name) => views.includes(name)) || (views.length === 0 && !unnamed)) return null;
  // The part before the view, which is "export default ".
  const place = unnamed as Node | null;
  return { views, exported, unnamed: place && { start: place.start, end: place.declaration.start } };
}
