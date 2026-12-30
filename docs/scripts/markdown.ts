// Turns an article in Markdown into the source of a Telma view, and what the rest of the site needs to know about it.
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import MarkdownIt, { type Token } from "markdown-it";
import { createHighlighter } from "shiki";
import type { Heading, Page, Section } from "../src/pages.ts";
import { PACKAGE_MANAGERS } from "../src/site.ts";
import { DIAGRAMS, fileNamesOf, markOf } from "./diagrams.ts";
import { findSteps } from "./steps.ts";

export interface Article {
  page: Page;
  sections: Section[];
  /** A module whose default export is the view. */
  code: string;
}

const LANGUAGES = ["ts", "tsx", "sh", "json", "html"];
/** In the plain "github-light" and "github-dark", some colors are too faint to read easily. */
const THEMES = { light: "github-light-default", dark: "github-dark-default" };
const highlighter = await createHighlighter({ themes: Object.values(THEMES), langs: LANGUAGES });

/** The classes in style.css for the colors of the themes. */
const COLORS: Record<string, string> = {
  "#CF222E, #FF7B72": "c-keyword",
  "#953800, #FFA657": "c-type",
  "#6639BA, #D2A8FF": "c-function",
  "#0550AE, #79C0FF": "c-constant",
  "#0A3069, #A5D6FF": "c-string",
  "#0550AE, #7EE787": "c-tag",
  "#116329, #7EE787": "c-key",
  "#59636E, #9198A1": "c-comment",
};
const PLAIN = "#1F2328, #F0F6FC";

/**
 * Colors the code. The highlighter writes the colors out on every word, which made pages up to three times as large,
 * so use classes instead, and nothing at all for plain text.
 */
function colorize(code: string, lang: string): string {
  const html = highlighter.codeToHtml(code, {
    lang: LANGUAGES.includes(lang) ? lang : "text",
    themes: THEMES,
    defaultColor: "light-dark()",
  });
  return html
    .replace(/<pre [^>]*>/, `<pre tabindex="0">`)
    .replace(/<span class="line">(.*?)<\/span>(?=\n|<\/code>)/g, "$1")
    .replace(/<span style="([^"]*)">([^<]*)<\/span>/g, (_, style: string, text: string) => {
      const color = /^color:light-dark\(([^)]*)\)/.exec(style)?.[1] ?? "";
      if (color === PLAIN) return text;
      if (!COLORS[color]) throw new Error(`Add a class for this color to COLORS and style.css: ${style} (${text})`);
      return `<span class="${COLORS[color]}">${text}</span>`;
    });
}

const markdown = new MarkdownIt();
const { escapeHtml } = markdown.utils;

/** The same as the IDs GitHub gives to headings in most cases, so links work in both places. */
const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

/** The text without its formatting. */
const plainText = (inline: Token): string =>
  (inline.children ?? []).map((t) => (t.type.endsWith("break") ? " " : t.content)).join("");

// ---- Blocks written between ::: lines ----

const FENCE = /^:::\s*([a-z-]*)\s*(.*)$/;

markdown.block.ruler.before(
  "fence",
  "container",
  (state, start, end, silent) => {
    const lineAt = (line: number) => state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]);
    const opening = FENCE.exec(lineAt(start));
    if (!opening?.[1]) return false;
    if (silent) return true;
    let close = start + 1;
    let inCode = false;
    for (; close < end; close++) {
      const line = lineAt(close);
      if (line.startsWith("```")) inCode = !inCode;
      if (!inCode && line.trim() === ":::") break;
    }
    if (close === end) throw new Error(`"::: ${opening[1]}" is never closed`);
    const open = state.push("container_open", "div", 1);
    open.info = opening[1];
    open.content = opening[2]!;
    open.map = [start, close];
    const { lineMax } = state;
    state.lineMax = close;
    state.md.block.tokenize(state, start + 1, close);
    state.lineMax = lineMax;
    state.push("container_close", "div", -1).info = opening[1];
    state.line = close + 1;
    return true;
  },
  { alt: ["paragraph", "list"] },
);

const rules = markdown.renderer.rules;

rules.container_open = (tokens, index) => {
  const { info, content } = tokens[index]!;
  if (info === "code-group") return `<div class="code-group"><PackageManagers />`;
  const title = content && `<p class="container-title">${escapeHtml(content)}</p>`;
  return `<div class="${info}">${title}`;
};
rules.container_close = () => "</div>\n";

const image = rules.image!;
/** `![Telma](logo)` is the logo for the theme. */
rules.image = (tokens, index, ...rest) =>
  tokens[index]!.attrGet("src") === "logo" ? "<Logo />" : image(tokens, index, ...rest);

rules.table_open = () => `<div class="table"><table>\n`;
rules.table_close = () => "</table></div>\n";

rules.fence = (tokens, index, _options, env) => {
  const place = env as { page: string; codes: number; base: string };
  const { info, content } = tokens[index]!;
  const [, lang = "", label] = /^(\S*)\s*(?:\[(.+)\])?$/.exec(info) ?? [];
  if (lang === "mermaid") return diagramOf(label, content, place.base);
  if (lang === "demo") {
    const [name, height] = label?.split(" ") ?? [];
    if (!name || !height) throw new Error('A demo needs a name and a rough height, as in "```demo [checkout 440]"');
    return `<Demo name="${name}" height="${height}" />\n`;
  }
  const colored = colorize(content.trimEnd(), lang);
  const block = `<div class="code">${colored}<CopyButton id="${place.page}:${place.codes++}" /></div>\n`;
  if (label === "signature") return `<div class="signature">${colored}</div>\n`;
  if (!label) return block;
  if (label.startsWith("example ")) return exampleOf(label.slice("example ".length), content.trimEnd(), colored, block);
  if (!(PACKAGE_MANAGERS as readonly string[]).includes(label)) {
    throw new Error(`The label of a code block must be one of ${PACKAGE_MANAGERS.join(", ")}: ${label}`);
  }
  return `<ForPackageManager name="${label}">${block}</ForPackageManager>\n`;
};

/** More lines than this are folded. */
const LONG = 60;

/** Code of an example under its file name, with the lines of each step wrapped so that they can be marked. */
function exampleOf(path: string, code: string, colored: string, block: string): string {
  const [demo, file] = path.split("/");
  const name = `<p class="file-name"><code>${file}</code></p>`;
  const lines = colored.split("\n");
  for (const { scenario, step, first, last } of findSteps(code)) {
    lines[first] = `<StepLines demo="${demo}" scenario="${scenario}" step="${step}">${lines[first]}`;
    // The line break belongs inside, since each step is a block of its own.
    lines[last] += "\n</StepLines>";
  }
  const marked = lines.join("\n").replaceAll("\n</StepLines>\n", "\n</StepLines>");
  const result = block.replace(colored, () => marked).replace(`<div class="code">`, `<div class="code example">`);
  if (lines.length <= LONG) return name + result;
  const id = / id="([^"]*)"/.exec(block)![1];
  return `${name}<LongCode id="${id}" lines="${lines.length}">${marked}</LongCode>\n`;
}

/** Two images, of which the style sheet shows the one for the theme. */
function diagramOf(label: string | undefined, content: string, base: string): string {
  if (!label) throw new Error('A diagram needs a label that says what it shows, as in "```mermaid [Paying]"');
  const images = fileNamesOf(label).map((name, index) => {
    const file = join(DIAGRAMS, name);
    const svg = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (!svg.endsWith(markOf(content)))
      throw new Error(`Run pnpm docs:diagrams, since a diagram has changed: ${label}`);
    const [, width, height] = /viewBox="\S+ \S+ (\S+) (\S+)"/.exec(svg)!;
    // Shrunk any further, the text would be too small to read. The rest is reached by scrolling.
    const least = `min-width: ${Math.ceil(Number(width) * 0.75)}px`;
    const size = `width="${Math.ceil(Number(width))}" height="${Math.ceil(Number(height))}" style="${least}"`;
    const src = `${base}diagrams/${name}`;
    return `<img class="${index ? "in-dark" : "in-light"}" src="${src}" ${size} alt="${escapeHtml(label)}" loading="lazy" />`;
  });
  // Wide diagrams scroll, which without a mouse needs the focus.
  return `<div class="diagram" tabindex="0" role="group" aria-label="Diagram">${images.join("")}</div>\n`;
}

// ---- From HTML to JSX ----

const VOID = /^(?:br|hr|img|input)$/;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' };
const unescape = (text: string) =>
  text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) =>
    name ? (NAMED[name] ?? all) : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal)),
  );

/** Articles can't contain HTML themselves, so every tag here comes from the renderer and is well formed. */
const toJsx = (html: string) =>
  html.replace(/(<\/?)([a-z][a-z\d]*)([^>]*)>|([^<]+)/gi, (_, open, tag, attributes, text) => {
    if (text !== undefined) return `{${JSON.stringify(unescape(text))}}`;
    const inJsx = attributes.replace(/\/$/, "").replace(/"([^"]*)"/g, (_: string, value: string) => {
      return `{${JSON.stringify(unescape(value))}}`;
    });
    return `${open}${tag}${inJsx}${VOID.test(tag) || attributes.endsWith("/") ? " /" : ""}>`;
  });

// ---- Articles ----

/** Reads the "name: value" lines between --- at the top. */
function splitFrontmatter(source: string): [fields: Record<string, string>, body: string] {
  const found = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!found) return [{}, source];
  const fields = found[1]!.split("\n").map((line) => {
    const [, name, value] = /^(\w+): (.+)$/.exec(line) ?? [];
    if (!name) throw new Error(`Expected "name: value" at the top of an article: ${line}`);
    return [name, value];
  });
  return [Object.fromEntries(fields), source.slice(found[0].length)];
}

/** Turns a link to another article, such as "./views.md#rules", into the address of that page. */
const hrefOf = (href: string, path: string, base: string) =>
  href.replace(/^(\.{1,2}\/[\w./-]+)\.md(?=#|$)/, (_, file) => {
    return (
      base +
      posix
        .join(posix.dirname(path), file)
        .slice(1)
        .replace(/^index$/, "")
    );
  });

export function convert(source: string, path: string, base: string): Article {
  const [fields, body] = splitFrontmatter(source);
  const tokens = markdown.parse(body, {});
  const headings: Heading[] = [];
  const sections: Section[] = [];
  let title = fields.title;
  let section: Section | undefined;

  for (const [index, token] of tokens.entries()) {
    for (const child of token.children ?? []) {
      const href = child.type === "link_open" && child.attrGet("href");
      if (href) child.attrSet("href", hrefOf(String(href), path, base));
    }
    if (token.type === "heading_open") {
      const inline = tokens[index + 1]!;
      const text = plainText(inline);
      const level = Number(token.tag.slice(1));
      if (level === 1) {
        title ??= text;
        section = { path, hash: "", title: text, text: "" };
      } else {
        const slug = slugOf(text);
        const same = headings.filter(({ id }) => id.replace(/-\d+$/, "") === slug).length;
        const id = same ? `${slug}-${same}` : slug;
        token.attrSet("id", id);
        headings.push({ level, id, text });
        section = { path, hash: id, title: text, text: "" };
        const anchor = new state.Token("anchor", "a", 0);
        anchor.content = id;
        inline.children!.push(anchor);
      }
      sections.push(section);
    } else if (token.type === "inline" && section && tokens[index - 1]?.type !== "heading_open") {
      section.text += `${plainText(token)} `;
    }
  }
  if (!title) throw new Error(`An article must have a title: ${path}`);

  const html = markdown.renderer.render(tokens, markdown.options, { page: path, codes: 0, base });
  return {
    page: { path, title, description: fields.description ?? "", headings },
    sections,
    code: [
      `import { view } from "telmajs/dom";`,
      `import { Demo, LongCode, StepLines } from "/src/demo.tsx";`,
      `import { CopyButton, ForPackageManager, PackageManagers } from "/src/code.tsx";`,
      `import { Logo } from "/src/logo.tsx";`,
      `export default view(() => <article>${toJsx(html)}</article>);`,
    ].join("\n"),
  };
}

const state = new markdown.core.State("", markdown, {});
rules.anchor = (tokens, index) =>
  `<a class="anchor" href="#${tokens[index]!.content}" aria-label="Link to this section">#</a>`;
