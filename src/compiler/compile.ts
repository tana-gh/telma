import { parseSync } from "vite";
import type { Node } from "./ast.ts";
import { attributesOf, type Call } from "./attributes.ts";
import { CompileError } from "./error.ts";
import { compute, value } from "./expression.ts";
import {
  attributeName,
  type ChildItem,
  childrenOf,
  contentOf,
  hasCall,
  outermostJsx,
  rawChildrenOf,
  stringOf,
} from "./jsx.ts";
import { type Chunk, type CompileResult, print } from "./print.ts";
import { replaceableViews } from "./replaceable.ts";
import { isTag, RAW_TEXT, SHARED, spaceOf, SVG_ONLY, VOID } from "./tags.ts";

/**
 * Transforms JSX into static HTML and code for the dynamic holes. Returns null if there is no JSX.
 * With name, views tell on the server that they are from the file of that name.
 * With hot, adds code to files that contain only views so that changes are applied in place.
 */
export function compile(source: string, file: string, { hot = false, name = "" } = {}): CompileResult | null {
  const parsed = parseSync(file, source);
  const [error] = parsed.errors;
  if (error) throw new CompileError(error.message, error.labels[0]?.start ?? 0);
  const program = parsed.program as unknown as Node;
  if (outermostJsx(program).length === 0) return null;

  let prefix = "_telma";
  while (source.includes(prefix)) prefix = `_${prefix}`;
  const templates: { html: string; fragment: boolean; svg: boolean }[] = [];
  /** Whether the place being transformed is inside HTML or SVG. null if the code can't tell, as at the root or in the children of a component. */
  let space: "html" | "svg" | null = null;
  const inside = <T>(next: typeof space, body: () => T): T => {
    const previous = space;
    space = next;
    try {
      return body();
    } finally {
      space = previous;
    }
  };
  const controls = importedControls(program);

  // ---- Expressions ----

  /** Keeps the original code and transforms only the JSX inside. With start and end, only for that part of it. */
  function expression(node: Node, start = node.start, end = node.end): Chunk[] {
    const chunks: Chunk[] = [];
    let position = start;
    for (const jsx of outermostJsx(node)) {
      if (jsx.start < start || jsx.end > end) continue;
      chunks.push({ start: position, end: jsx.start }, ...viewOf(jsx));
      position = jsx.end;
    }
    chunks.push({ start: position, end });
    return chunks;
  }

  /** Makes an expression that returns a View. */
  function viewOf(node: Node): Chunk[] {
    if (node.type === "JSXFragment") return block(childrenOf(node));
    const name = node.openingElement.name as Node;
    if (controlOf(name) || isTag(name)) return block([{ kind: "element", node, start: node.start }]);
    return component(node);
  }

  /** The children to pass to a component, Show and so on. Returns null if there are none. */
  function childrenValue(node: Node): Chunk[] | null {
    const children = childrenOf(node);
    const [only] = children;
    if (!only) return null;
    if (children.length > 1 || only.kind === "text") return block(children);
    if (only.kind === "element") return viewOf(only.node);
    // Functions are passed as is. For values that never change, too, the receiver decides whether it is text or an element when placing it.
    if (/^(Arrow)?FunctionExpression$/.test(only.node.type)) return expression(only.node);
    return hasCall(only.node) ? block(children) : ["(", ...value(only.node), ")"];
  }

  /** The component decides where the children passed to it are placed. */
  const component = (node: Node): Chunk[] => inside(null, () => componentCall(node));

  function componentCall(node: Node): Chunk[] {
    const { name, attributes } = node.openingElement;
    const chunks: Chunk[] = [{ start: name.start, end: name.end }, "({"];
    for (const attribute of attributes as Node[]) {
      if (attribute.type === "JSXSpreadAttribute") {
        chunks.push(" ...(", ...value(attribute.argument), "),");
        continue;
      }
      const key = attributeName(attribute);
      const { value: v } = attribute;
      chunks.push(` ${JSON.stringify(key)}: `);
      if (v === null) chunks.push("true");
      else if (v.type === "Literal") chunks.push(stringOf(v));
      else chunks.push("(", ...expression(contentOf(v)), ")");
      chunks.push(",");
    }
    const children = childrenValue(node);
    if (children) chunks.push(" children: ", ...children, ",");
    chunks.push(" })");
    return chunks;
  }

  // ---- Elements ----

  /** A View that builds a series of nodes. If there is only one element, returns just that element. */
  const block = (items: ChildItem[]): Chunk[] => inside(space ?? spaceOf(items), () => blockOf(items));

  function blockOf(items: ChildItem[]): Chunk[] {
    const [first] = items;
    const single =
      items.length === 1 && first!.kind === "element" && isTag(first!.node.openingElement.name) ? first!.node : null;
    let html = "";
    const refs: string[] = [];
    const work: Chunk[] = [];
    const call: Call = (name, ...args) => {
      work.push(` ${prefix}.${name}(`);
      args.forEach((arg, i) => work.push(...(i ? [", "] : []), ...arg));
      work.push(");");
    };
    /** Finds every position before starting to change anything, since adding elements along the way would shift them. */
    const ref = (path: number[]): Chunk[] => {
      if (path.length === 0) return ["_root"];
      refs.push(` const _n${refs.length} = ${prefix}.at(_root, ${path.join(", ")});`);
      return [`_n${refs.length - 1}`];
    };

    const visit = (node: Node, path: number[]) => {
      const tag = node.openingElement.name.name as string;
      if (space === "svg" && tag !== "svg" && !SHARED.has(tag) && !SVG_ONLY.has(tag)) {
        throw new CompileError(
          `<${tag}> cannot be written directly inside <svg>. Wrap it in <foreignObject>`,
          node.start,
        );
      }
      if (space !== "svg" && SVG_ONLY.has(tag)) {
        throw new CompileError(`<${tag}> must be written inside <svg>`, node.start);
      }
      let self: Chunk[] | undefined;
      const target = () => (self ??= ref(path));

      const written = attributesOf(node, prefix);
      html += `<${tag}${written.html}>`;
      written.setUp(call, target);

      // Inside <svg>, the browser reads these like any other element.
      const isRaw = space !== "svg" && (tag === "style" || tag === "script");
      const children = isRaw ? rawChildrenOf(node, tag) : childrenOf(node);
      if (VOID.has(tag)) {
        if (children[0]) throw new CompileError(`<${tag}> cannot have children`, children[0].start);
        written.finish(call, target);
        return;
      }
      const childSpace = tag === "svg" ? "svg" : tag === "foreignObject" ? "html" : (space ?? "html");
      inside(childSpace, () => visitChildren(children, path, 0, tag));
      html += `</${tag}>`;
      written.finish(call, target);
    };

    const visitChildren = (children: ChildItem[], path: number[], offset: number, tag = "") => {
      children.forEach((child, index) => {
        const childPath = [...path, index + offset];
        if (child.kind === "text") {
          html += child.html;
          return;
        }
        if (space !== "svg" && RAW_TEXT.has(tag)) {
          throw new CompileError(`<${tag}> can only contain text`, child.start);
        }
        if (child.kind === "hole") {
          const only = children.length === 1;
          html += only ? " " : "<!---->";
          const node = ref(childPath);
          if (hasCall(child.node)) {
            const place = only ? node : [`${prefix}.hole(`, ...node, ")"];
            call("text", ["_s"], place, compute(child.node));
          } else call("insert", ["_s"], node, value(child.node));
          return;
        }
        const childName = child.node.openingElement.name as Node;
        const control = controlOf(childName);
        if (!control && isTag(childName)) {
          visit(child.node, childPath);
          return;
        }
        html += "<!---->";
        const marker = ref(childPath);
        if (control) controlFlow(control, child.node, marker, call);
        else call("place", ["_s"], marker, component(child.node));
      });
    };

    if (single) visit(single, []);
    else {
      // The first node of a series must be one that is never added or removed later.
      const dynamicStart = !first || (first.kind === "element" && controlOf(first.node.openingElement.name));
      if (dynamicStart) html += "<!---->";
      visitChildren(items, [], dynamicStart ? 1 : 0);
    }

    templates.push({ html, fragment: !single, svg: space === "svg" });
    return [
      `${prefix}.rendered((_s) => { const _root = ${prefix}_t${templates.length - 1}();`,
      ...refs,
      ...work,
      name ? ` return _root; }, ${JSON.stringify(name)})` : " return _root; })",
    ];
  }

  function controlFlow(control: string, node: Node, marker: Chunk[], call: Call): void {
    const attributes = new Map<string, Node>();
    for (const attribute of node.openingElement.attributes as Node[]) {
      const key = attributeName(attribute);
      if (attribute.value?.type !== "JSXExpressionContainer") {
        throw new CompileError(`Pass a value to ${key} of <${control}> with {}`, attribute.start);
      }
      attributes.set(key, contentOf(attribute.value));
    }
    const required = (key: string): Node => {
      const found = attributes.get(key);
      if (!found) throw new CompileError(`<${control}> needs ${key}`, node.start);
      return found;
    };
    const content = (): Chunk[] => {
      const children = childrenOf(node);
      const [child] = children;
      if (children.length !== 1 || child!.kind !== "hole") {
        throw new CompileError(
          `<${control}> must contain exactly one {}`,
          (children.find((c) => c.kind !== "hole") ?? children[1] ?? node).start,
        );
      }
      return expression(child!.node);
    };
    switch (control) {
      case "Show":
        call(
          "show",
          ["_s"],
          marker,
          compute(required("when")),
          childrenValue(node) ?? ["null"],
          ...(attributes.has("key") ? [value(required("key"))] : []),
        );
        break;
      case "For":
        call("each", ["_s"], marker, compute(required("each")), value(required("key")), content());
        break;
      case "Switch":
        call("steps", ["_s"], marker, compute(required("on")), content());
        break;
    }
  }

  function controlOf(name: Node): string | undefined {
    return name.type === "JSXIdentifier" ? controls.get(name.name) : undefined;
  }

  const own = hot ? replaceableViews(program) : null;
  const unnamed = own?.unnamed;
  // hot needs a name to refer to a view by.
  const body = unnamed
    ? [
        ...expression(program, 0, unnamed.start),
        `const ${prefix}_default = `,
        ...expression(program, unnamed.end, source.length),
      ]
    : expression(program, 0, source.length);
  const header = [
    `import * as ${prefix} from "telmajs/dom/internal";`,
    ...templates.map(
      ({ html, fragment, svg }, i) =>
        `const ${prefix}_t${i} = ${prefix}.template(${JSON.stringify(html)}${svg ? `, ${fragment}, true` : fragment ? ", true" : ""});`,
    ),
  ];
  let footer = "";
  if (own) {
    const views = [...own.views, ...(unnamed ? [`default: ${prefix}_default`] : [])];
    const exported = [...own.exported, ...(unnamed ? ["default"] : [])];
    footer =
      (unnamed ? `\nexport { ${prefix}_default as default };` : "") +
      "\nif (import.meta.hot) { import.meta.hot.accept(); " +
      `${prefix}.hot(import.meta.hot, { ${views.join(", ")} }, ${JSON.stringify(exported)}); }\n`;
  }
  return print([`${header.join("\n")}\n`, ...body, footer], source, file);
}

function importedControls(program: Node): Map<string, string> {
  const found = new Map<string, string>();
  for (const statement of program.body as Node[]) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== "telmajs/dom") continue;
    for (const specifier of statement.specifiers as Node[]) {
      const name = specifier.imported?.name;
      if (["Show", "For", "Switch"].includes(name)) found.set(specifier.local.name, name);
    }
  }
  return found;
}
