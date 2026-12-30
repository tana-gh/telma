// Messages: commands that change the state, and events that say what happened.
import { command, event } from "telmajs";
import { Articles } from "./state.ts";
import type { Article } from "./types.ts";

export const SetArticles = command("SetArticles", Articles, (s, items: Article[]) => {
  s.items = items;
});
export const PutArticle = command("PutArticle", Articles, (s, article: Article) => {
  s.items = s.items?.map((a) => (a.id === article.id ? article : a)) ?? null;
});
export const SavePressed = event("SavePressed");
export const RetryPressed = event("RetryPressed");
export const DiscardPressed = event("DiscardPressed");
export const KeepPressed = event("KeepPressed");
