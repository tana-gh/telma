// Services: what the app asks of the world outside. These only wait a little instead of talking to a server.
import { service } from "telmajs";
import type { Article } from "./types.ts";

const articles: Article[] = [
  { id: 1, title: "Introduction", body: "This is an introduction to Telma." },
  { id: 2, title: "What is a scenario?", body: "A flow that spans several steps." },
  { id: 3, title: "Pages and URLs", body: "The URL is a reflection of the page." },
];

/** Answers after a short wait. If set to fail, fails just once. */
async function respond<T>(value: T, signal: AbortSignal): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, 600));
  signal.throwIfAborted();
  const fail = document.querySelector<HTMLInputElement>("#fail")!;
  if (fail.checked) {
    fail.checked = false;
    throw new Error("The request failed");
  }
  return value;
}

export const fetchArticles = service("fetchArticles", (_: void, signal: AbortSignal) => respond(articles, signal));
export const saveArticle = service("saveArticle", (article: Article, signal: AbortSignal) => respond(article, signal));
