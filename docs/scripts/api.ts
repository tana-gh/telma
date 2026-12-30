// Takes the types and comments of the public API out of Telma's source, and turns them into Markdown.
// An article lists the names to show between "::: api telmajs" and ":::", with links to where the guide explains them.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseSync } from "vite";

/** Part of a syntax tree, in the ESTree format. */
type Node = { type: string; start: number; end: number } & Record<string, any>;

interface Module {
  source: string;
  body: Node[];
  comments: { type: string; value: string; start: number; end: number }[];
}
/** The declarations with one name: several if a function is overloaded. */
interface Declaration {
  module: Module;
  nodes: Node[];
}

const ROOT = join(import.meta.dirname, "../..");
export const SOURCE = join(ROOT, "src");
const ENTRIES: Record<string, string> = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).exports;

// ---- Finding declarations ----

function load(file: string): Module {
  const source = readFileSync(file, "utf8");
  const { program, comments } = parseSync(file, source);
  return { source, body: program.body as unknown as Node[], comments };
}

/** Everything a module exports, following exports from other modules. */
function exportsOf(file: string): Map<string, Declaration> {
  const module = load(file);
  const found = new Map<string, Declaration>();
  for (const node of module.body) {
    if (node.type !== "ExportNamedDeclaration") continue;
    if (node.source) {
      const from = exportsOf(join(dirname(file), node.source.value));
      for (const { local, exported } of node.specifiers) found.set(exported.name, from.get(local.name)!);
    } else if (node.declaration) {
      const { declaration } = node;
      const name = (declaration.id ?? declaration.declarations[0].id).name;
      const same = found.get(name);
      if (same) same.nodes.push(node);
      else found.set(name, { module, nodes: [node] });
    }
  }
  return found;
}

// ---- Turning them into Markdown ----

/** The text of the comment just before a node. */
function commentOf({ source, comments }: Module, node: Node): string {
  const comment = comments.findLast(({ end }) => end <= node.start);
  if (!comment?.value.startsWith("*") || source.slice(comment.end, node.start).trim()) return "";
  return comment.value
    .slice(1)
    .split("\n")
    .map((line) => line.replace(/^\s*\* ?/, ""))
    .join("\n")
    .trim();
}

/** The label sets it apart from examples. */
const block = (code: string) => `\`\`\`ts [signature]\n${code}\n\`\`\``;
/** Leaves out comments, which are shown separately, and NoInfer, which only affects how types are inferred. */
const tidy = (type: string) => type.replace(/\/\*\*[\s\S]*?\*\/\s*/g, "").replace(/\bNoInfer<(\w+)>/g, "$1");

/** A parameter as the caller sees it: without default values and destructuring. */
function parameterOf(source: string, node: Node): string {
  const isOptional = node.type === "AssignmentPattern" || node.optional;
  const target = node.type === "AssignmentPattern" ? node.left : node;
  const name = { Identifier: target.name, RestElement: `...${target.argument?.name}` }[target.type as string];
  const type = target.typeAnnotation ? source.slice(target.typeAnnotation.start, target.typeAnnotation.end) : "";
  return tidy(`${name?.replace(/^_/, "") ?? "options"}${isOptional ? "?" : ""}${type}`);
}

function functionOf(source: string, { id, typeParameters, params, returnType }: Node): string {
  const textOf = (node: Node | null) => (node ? source.slice(node.start, node.end) : "");
  const all = params.map((param: Node) => parameterOf(source, param));
  const line = `function ${id.name}${textOf(typeParameters)}(${all.join(", ")})${textOf(returnType)};`;
  if (line.length <= 84 && !line.includes("\n")) return line;
  // A single object that already spans lines, such as props, is laid out as it is in the source.
  if (all.length === 1 && all[0]!.includes("\n")) return line;
  const each = all.map((param: string) => `  ${param},\n`).join("");
  return `function ${id.name}${textOf(typeParameters)}(\n${each})${textOf(returnType)};`;
}

function membersOf(module: Module, members: Node[]): string {
  // Definitions and the like have fields that only Telma uses. Those have no comment, and aren't shown.
  const isDefinition = members.some(({ key }) => key?.name === "kind" || module.source[key?.start - 1] === "[");
  return members
    .filter((member) => !isDefinition || commentOf(module, member))
    .map((member) => {
      const comment = commentOf(module, member);
      const signature = module.source
        .slice(member.start, member.end)
        .replace(/;$/, "")
        .replace(/^readonly /, "");
      return `- \`${tidy(signature).replace(/\s+/g, " ")}\`\n\n${comment.replace(/^(?=.)/gm, "  ")}`.trim();
    })
    .join("\n\n");
}

/** The props of an element such as <Show>, if they are explained one by one. */
function propsOf(module: Module, { params }: Node): string {
  const members: Node[] = params.flatMap((param: Node) => param.typeAnnotation?.typeAnnotation.members ?? []);
  return members.some((member) => commentOf(module, member)) ? membersOf(module, members) : "";
}

const lines = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

function describe(name: string, { module, nodes }: Declaration): string {
  const { source } = module;
  const declarations = nodes.map((node) => ({ node, declaration: node.declaration as Node }));
  const [{ node, declaration }] = declarations as [(typeof declarations)[number]];
  const comment = commentOf(module, node);
  if (!comment) throw new Error(`${name} has no comment, so there is nothing to say about it`);
  const code = source.slice(declaration.start, declaration.end);
  const head = () => tidy(code.slice(0, declaration.body.start - declaration.start).trim());

  switch (declaration.type) {
    case "FunctionDeclaration":
    case "TSDeclareFunction": {
      const overloads = declarations.filter((d) => d.declaration.type === "TSDeclareFunction");
      return lines(
        ...(overloads.length ? overloads : declarations).map(({ node, declaration }) =>
          lines(block(functionOf(source, declaration)), commentOf(module, node), propsOf(module, declaration)),
        ),
      );
    }
    case "TSInterfaceDeclaration":
      return lines(block(head()), comment, membersOf(module, declaration.body.body));
    case "ClassDeclaration":
      return lines(block(head()), comment);
    case "TSTypeAliasDeclaration":
      return lines(block(code), comment);
    case "VariableDeclaration":
      return lines(block(`const ${name}`), comment);
    default:
      throw new Error(`Can't describe ${name}, which is a ${declaration.type}`);
  }
}

// ---- Articles ----

/** What can be imported, but only for use by Telma itself. */
const INTERNAL: Record<string, readonly string[]> = { "telmajs/head": ["HEAD_MARK", "tagsOf"] };
/** Those not here are only for the code that the compiler produces. */
const PUBLIC = [
  "telmajs",
  "telmajs/dom",
  "telmajs/router",
  "telmajs/url",
  "telmajs/head",
  "telmajs/server",
  "telmajs/vite",
];

const exportsFrom = (entry: string) => {
  const file = ENTRIES[entry.replace(/^telmajs/, ".")];
  if (!file) throw new Error(`Nothing can be imported from ${entry}`);
  return exportsOf(join(ROOT, file));
};

const LIST = /^::: (api|types) (\S+)\n([\s\S]*?)^:::$/gm;
const ITEM = /^- `(\w+)`(?:: (.+))?$/;

/**
 * Replaces the lists of names in an article. "::: api" gives each a description made from the source, followed by a link to
 * the guide. "::: types" is for types that are only returned or received, and keeps what the article says about them.
 */
export function expandApi(article: string): string {
  return article.replace(LIST, (_, kind: string, entry: string, list: string) => {
    const all = exportsFrom(entry);
    const items = list
      .trim()
      .split("\n")
      .map((line) => {
        const [, name, text] = ITEM.exec(line) ?? [];
        const found = name && all.get(name);
        if (!found) throw new Error(`${entry} doesn't export this: ${line}`);
        if (kind === "types") return line;
        return `### \`${name}\`\n\n${lines(describe(name, found), text ? `In the guide: ${text}` : "")}`;
      });
    return items.join(kind === "types" ? "\n" : "\n\n");
  });
}

/** Everything public that no article lists, and anything listed twice. */
export function checkApi(articles: string[]): string[] {
  const listed = articles.flatMap((article) =>
    [...article.matchAll(LIST)].flatMap(([, , entry, list]) =>
      list!
        .trim()
        .split("\n")
        .map((line) => `${ITEM.exec(line)?.[1]} of ${entry}`),
    ),
  );
  const missing = PUBLIC.flatMap((entry) =>
    [...exportsFrom(entry).keys()]
      .filter((name) => !INTERNAL[entry]?.includes(name))
      .map((name) => `${name} of ${entry}`)
      .filter((name) => !listed.includes(name)),
  );
  const repeated = listed.filter((name, index) => listed.indexOf(name) !== index);
  return [...missing.map((name) => `not listed: ${name}`), ...repeated.map((name) => `listed twice: ${name}`)];
}
