// Writing the generated code, with a source map.
import { addMapping, GenMapping, setSourceContent, toEncodedMap } from "@jridgewell/gen-mapping";

export interface CompileResult {
  code: string;
  map: ReturnType<typeof toEncodedMap>;
}

/** Generated code, or a range of the original code. */
export type Chunk = string | { start: number; end: number };

export function print(chunks: Chunk[], source: string, file: string): CompileResult {
  const map = new GenMapping({ file });
  setSourceContent(map, file, source);
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") lineStarts.push(i + 1);

  let code = "";
  let line = 1;
  let column = 0;
  const write = (text: string) => {
    code += text;
    const last = text.lastIndexOf("\n");
    if (last < 0) column += text.length;
    else {
      line += text.split("\n").length - 1;
      column = text.length - last - 1;
    }
  };
  let originalLine = 0;
  for (const chunk of chunks) {
    if (typeof chunk === "string") {
      write(chunk);
      continue;
    }
    // Record the original position for each word.
    let position = chunk.start;
    for (const token of source.slice(chunk.start, chunk.end).match(/\n|[\p{L}\p{N}_$]+|[^\n\p{L}\p{N}_$]+/gu) ?? []) {
      if (lineStarts[originalLine]! > position) originalLine = 0;
      while (originalLine + 1 < lineStarts.length && lineStarts[originalLine + 1]! <= position) originalLine++;
      addMapping(map, {
        generated: { line, column },
        original: { line: originalLine + 1, column: position - lineStarts[originalLine]! },
        source: file,
      });
      write(token);
      position += token.length;
    }
  }
  return { code, map: toEncodedMap(map) };
}
