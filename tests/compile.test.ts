import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { describe, expect, test } from "vitest";
import { compile } from "../src/compiler/compile.ts";
import { CompileError } from "../src/compiler/error.ts";

const imports = `import { For, Show, Switch } from "telmajs/dom";\n`;
const compiled = (code: string) => compile(imports + code, "a.tsx")!.code;
const html = (jsx: string) => {
  const literal = compiled(`const v = ${jsx};`).match(/_t0 = _telma\.template\((".*")\);/)![1]!;
  return JSON.parse(literal) as string;
};
/** The error message, and the code at the position it points to. */
const errorOf = (code: string) => {
  const source = imports + code;
  try {
    compile(source, "a.tsx");
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return [error.message, source.slice(error.position).split("\n")[0]];
  }
  throw new Error("There was no error");
};

describe("output", () => {
  test("static parts become one piece of HTML, and only holes get code", () => {
    expect(
      compiled(`const v = (
  <section class="cart">
    <h2>Cart</h2>
    <p>
      Total: <b>{ask(total)}</b> yen
    </p>
    <button disabled={ask(busy)} title={label} onClick={() => emit(Buy)}>Buy</button>
  </section>
);`),
    ).toMatchInlineSnapshot(`
      "import * as _telma from "telmajs/dom/internal";
      const _telma_t0 = _telma.template("<section class=\\"cart\\"><h2>Cart</h2><p>Total: <b> </b> yen</p><button>Buy</button></section>");
      import { For, Show, Switch } from "telmajs/dom";
      const v = (
        _telma.rendered((_s) => { const _root = _telma_t0(); const _n0 = _telma.at(_root, 1, 1, 0); const _n1 = _telma.at(_root, 2); _telma.text(_s, _n0, () => (ask(total))); _telma.on(_n1, "click", () => emit(Buy)); _telma.attr(_s, _n1, "disabled", () => (ask(busy))); _telma.setAttr(_n1, "title", label); return _root; })
      );"
    `);
  });

  test("branches, repetition and other views", () => {
    expect(
      compiled(`const v = (
  <ul>
    <For each={ask(rows)} key={(r) => r.id}>{(r) => <li>{r().name}</li>}</For>
    <Show when={ask(error)}><p>Failed</p></Show>
    <Switch on={ask(flow)}>{{ idle: null, busy: () => <Busy kind="a" big n={1} /> }}</Switch>
    <Footer />
  </ul>
);`),
    ).toMatchInlineSnapshot(`
      "import * as _telma from "telmajs/dom/internal";
      const _telma_t0 = _telma.template("<li> </li>");
      const _telma_t1 = _telma.template("<p>Failed</p>");
      const _telma_t2 = _telma.template("<ul><!----><!----><!----><!----></ul>");
      import { For, Show, Switch } from "telmajs/dom";
      const v = (
        _telma.rendered((_s) => { const _root = _telma_t2(); const _n0 = _telma.at(_root, 0); const _n1 = _telma.at(_root, 1); const _n2 = _telma.at(_root, 2); const _n3 = _telma.at(_root, 3); _telma.each(_s, _n0, () => (ask(rows)), (r) => r.id, (r) => _telma.rendered((_s) => { const _root = _telma_t0(); const _n0 = _telma.at(_root, 0); _telma.text(_s, _n0, () => (r().name)); return _root; })); _telma.show(_s, _n1, () => (ask(error)), _telma.rendered((_s) => { const _root = _telma_t1(); return _root; })); _telma.steps(_s, _n2, () => (ask(flow)), { idle: null, busy: () => Busy({ "kind": "a", "big": true, "n": (1), }) }); _telma.place(_s, _n3, Footer({ })); return _root; })
      );"
    `);
  });

  test("files without JSX are left alone", () => {
    expect(compile("export const a = 1 < 2;", "a.tsx")).toBeNull();
  });

  test("names do not clash", () => {
    expect(compiled("const _telma = <p />;")).toContain("import * as __telma from");
  });

  test("a For imported from elsewhere is treated as an ordinary view", () => {
    const code = compile(`import { For } from "./my.ts"; const v = <p><For a={1} /></p>;`, "a.tsx")!.code;
    expect(code).toContain("_telma.place(");
  });
});

describe("children and series", () => {
  const view = (jsx: string) => compiled(`const v = ${jsx};`).split("const v = ")[1]!.replaceAll("_telma.", "");

  test("a single element is passed without a wrapper", () => {
    expect(view("<Card><p>a</p></Card>")).toMatchInlineSnapshot(
      `"Card({ children: rendered((_s) => { const _root = _telma_t0(); return _root; }), });"`,
    );
  });

  test("values that never change and functions are passed as they are", () => {
    expect(view("<Card>{children}</Card>")).toMatchInlineSnapshot(`"Card({ children: (children), });"`);
    expect(view("<Card>{(x) => <p>{x}</p>}</Card>")).toMatchInlineSnapshot(
      `"Card({ children: (x) => rendered((_s) => { const _root = _telma_t0(); const _n0 = at(_root, 0); insert(_s, _n0, x); return _root; }), });"`,
    );
  });

  test("text and values that follow changes are passed as a series", () => {
    expect(view("<Card>Total {ask(total)}</Card>")).toMatchInlineSnapshot(
      `"Card({ children: rendered((_s) => { const _root = _telma_t0(); const _n0 = at(_root, 1); text(_s, hole(_n0), () => (ask(total))); return _root; }), });"`,
    );
  });

  test("a series whose first node may come and go gets a fixed marker", () => {
    const code = compiled(`const v = <><Show when={a()}><p /></Show>x</>;`);
    expect(code).toContain('_telma.template("<!----><!---->x", true)');
    expect(compiled(`const v = <>x<Show when={a()}><p /></Show></>;`)).toContain('"x<!---->", true');
    expect(compiled("const v = <></>;")).toContain('"<!---->", true');
  });

  test("a series inside an element is expanded in place", () => {
    expect(html("<p>a<>b<i /></>c</p>")).toBe("<p>ab<i></i>c</p>");
  });
});

describe("SVG", () => {
  const templates = (jsx: string) =>
    [...compiled(`const v = ${jsx};`).matchAll(/_telma\.template\((.*)\);/g)].map((m) => JSON.parse(`[${m[1]}]`));

  test("components and rows made only of shapes are created as SVG", () => {
    expect(templates("<g><path /></g>")).toEqual([["<g><path></path></g>", false, true]]);
    expect(templates("<><circle /><a /></>")).toEqual([["<circle></circle><a></a>", true, true]]);
    // Which kind a row's <a> is depends on what surrounds it.
    expect(templates("<svg><For each={a()} key={k}>{() => <a />}</For></svg>")).toEqual([
      ["<a></a>", false, true],
      ["<svg><!----></svg>"],
    ]);
  });

  test("inside foreignObject, and for children passed to components, it goes back to HTML", () => {
    expect(
      templates("<svg><foreignObject><Show when={a()}><a /></Show></foreignObject><Box><p /></Box></svg>"),
    ).toEqual([["<a></a>"], ["<p></p>"], ["<svg><foreignObject><!----></foreignObject><!----></svg>"]]);
  });
});

describe("HTML", () => {
  test.each([
    ["removes whitespace that contains line breaks", "<p>\n  a\n  b <i>c</i>{' '}\n  d\n</p>", "<p>a b <i>c</i> d</p>"],
    [
      "keeps special characters",
      `<p title='"a" & b'>{"<b>&amp;"} &lt; a & b &nbsp;</p>`,
      `<p title="&quot;a&quot; &amp; b">&lt;b&gt;&amp;amp; &lt; a &amp; b &nbsp;</p>`.replace("&gt;", ">"),
    ],
    [
      "attributes with fixed values",
      `<input disabled required={false} aria-busy={false} maxlength={3} />`,
      `<input disabled="" aria-busy="false" maxlength="3">`,
    ],
    ["comments", "<p>a{/* ignored */}b</p>", "<p>ab</p>"],
  ])("%s", (_, jsx, expected) => {
    expect(html(jsx)).toBe(expected);
  });
});

describe("errors", () => {
  test.each([
    ["an element inside an expression", `const v = <p>{ok ? <a /> : null}</p>;`, "<Show>", "<a />"],
    ["a spread on a branch", `const v = <Show {...a} />;`, "{...value}", "{...a}"],
    ["the value of ref", `const v = <p ref="a" />;`, "takes a function", "ref"],
    ["an element inside For", `const v = <For each={a()} key={k}><p /></For>;`, "exactly one {}", "<p />"],
    ["a branch in a component's children", `const v = <Card>{ok ? <a /> : null}</Card>;`, "<Show>", "<a />"],
    ["a missing key", `const v = <ul><For each={a()}>{f}</For></ul>;`, "needs key", "<For"],
    ["an element that cannot have children", `const v = <br>a</br>;`, "cannot have children", "a</br>"],
    ["a shape outside SVG", `const v = <div><path d="" /></div>;`, "inside <svg>", "<path"],
    [
      "HTML inside SVG",
      `const v = <svg><For each={a()} key={k}>{() => <div />}</For></svg>;`,
      "<foreignObject>",
      "<div",
    ],
    ["the value of autofocus", `const v = <input autofocus={a()} />;`, "true or false", "autofocus"],
    ["a syntax error", `const v = <p>;`, "", ""],
  ])("%s", (_, code, message, at) => {
    const [actual, position] = errorOf(code);
    expect(actual).toContain(message);
    expect(position!.slice(0, at.length)).toBe(at);
  });
});

test("the source map points to the original positions of moved code and nested expressions, even after non-ASCII text", () => {
  const source = `const 前 = 1;
const v = (
  <ul onClick={() => 押した()}>
    <For each={ask(rows)} key={byId}>
      {(r) => <li>{r().name}</li>}
    </For>
  </ul>
);
const 後 = 2;`;
  const withImports = imports + source;
  const { code, map } = compile(withImports, "a.tsx")!;
  const trace = new TraceMap(map as any);
  const positionIn = (text: string, needle: string) => {
    const lines = text.slice(0, text.indexOf(needle)).split("\n");
    return { line: lines.length, column: lines.at(-1)!.length };
  };
  for (const needle of ["前", "押した", "rows", "byId", "name", "後"]) {
    const { line, column } = originalPositionFor(trace, positionIn(code, needle));
    expect({ line, column }, needle).toEqual(positionIn(withImports, needle));
  }
});

test("bind for checked on a radio button is an error", () => {
  expect(() => compiled(`const v = <input type="radio" name="a" checked={bind(D, "on")} />;`)).toThrow("radio button");
  expect(() => compiled(`const v = <input type="checkbox" checked={bind(D, "on")} />;`)).not.toThrow();
});

describe("<style> and <script>", () => {
  test("their contents are written as they are", () => {
    expect(html('<p><style>{`a>b{content:"<&"}`}</style></p>')).toBe('<p><style>a>b{content:"<&"}</style></p>');
    expect(html("<p><script>if (a &amp;&amp; b) c();</script></p>".replaceAll("&amp;", "&"))).toBe(
      "<p><script>if (a && b) c();</script></p>",
    );
    // Inside SVG, the browser reads them like other elements.
    expect(html('<svg><style>{`a{content:"&"}`}</style></svg>')).toBe(
      "<svg><style>a{content:&quot;&amp;&quot;}</style></svg>",
    );
  });
  test("what the browser would misread is an error", () => {
    expect(errorOf('const v = <style>{"</STYLE>"}</style>;')[0]).toContain('cannot contain "</style"');
    expect(errorOf("const v = <style>a &gt; b</style>;")[0]).toContain("character references");
    expect(errorOf("const v = <style>{color()}</style>;")).toEqual([
      "<style> can only contain text",
      "{color()}</style>;",
    ]);
  });
});
