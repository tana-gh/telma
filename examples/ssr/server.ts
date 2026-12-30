// Serves the articles example with HTML made on the server.
// With --production, builds it first and serves the result.
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { devPages, type RenderPage } from "telmajs/vite";
import { createBuilder, createServer as createViteServer } from "vite";
import type { Article } from "../articles/types.ts";

const root = import.meta.dirname;
const configFile = join(root, "vite.config.ts");
const port = Number(process.env.PORT ?? 5173);

// ---- Data. Kept in memory, and lost when the server stops. ----

let articles: Article[] = [
  { id: 1, title: "Introduction", body: "This is an introduction to Telma." },
  { id: 2, title: "What is a scenario?", body: "A flow that spans several steps." },
  { id: 3, title: "Pages and URLs", body: "The URL is a reflection of the page." },
];
async function api(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const reply = (status: number, value: unknown) => {
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  };
  if (request.method === "GET" && request.url === "/api/articles") return reply(200, articles);
  const id = Number(request.url!.match(/^\/api\/articles\/(\d+)$/)?.[1]);
  if (request.method !== "PUT" || !articles.some((a) => a.id === id)) return reply(404, null);
  let body = "";
  for await (const chunk of request.setEncoding("utf8")) body += chunk;
  const { title, body: text } = JSON.parse(body);
  if (typeof title !== "string" || typeof text !== "string") return reply(400, null);
  const article = { id, title, body: text };
  articles = articles.map((a) => (a.id === id ? article : a));
  reply(200, article);
}

// ---- Pages ----

interface Site {
  /** Serves scripts and so on. Calls next if the request is for a page. */
  assets(request: IncomingMessage, response: ServerResponse, next: () => void): void;
  renderPage: RenderPage;
}

async function development(): Promise<Site> {
  const vite = await createViteServer({ configFile, server: { middlewareMode: true } });
  return { assets: vite.middlewares, renderPage: devPages(vite) };
}

async function production(): Promise<Site> {
  await (await createBuilder({ configFile })).buildApp();
  const { renderPage } = await import(pathToFileURL(join(root, "dist/client-server/pages.js")).href);
  const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css" };
  return {
    assets(request, response, next) {
      if (!request.url!.startsWith("/assets/")) return next();
      const name = basename(new URL(request.url!, "http://localhost").pathname);
      try {
        const file = readFileSync(join(root, "dist/client/assets", name));
        response.writeHead(200, { "content-type": types[extname(name)] ?? "application/octet-stream" }).end(file);
      } catch {
        response.writeHead(404).end();
      }
    },
    renderPage,
  };
}

const site = await (process.argv.includes("--production") ? production() : development());

async function page(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(`http://localhost${request.url}`);
  const { status, headers, html } = await site.renderPage(url, async () => articles);
  response.writeHead(status, headers).end(html);
}

const server = createServer((request, response) => {
  const respond = (handle: typeof page) =>
    handle(request, response).catch((error) => {
      console.error(error);
      if (!response.headersSent) response.writeHead(500).end("Something went wrong");
    });
  if (request.url!.startsWith("/api/")) void respond(api);
  else site.assets(request, response, () => void respond(page));
});
server.listen(port, "127.0.0.1", () => {
  console.log(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
});
