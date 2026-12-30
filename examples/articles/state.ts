// State: the values the app holds.
import { store } from "telmajs";
import type { Article } from "./types.ts";

/** items is null until the articles have been fetched. */
export const Articles = store("articles", { state: { items: null as Article[] | null } });
export const App = store("app", { children: [Articles] });
export const Draft = store("draft", { state: { title: "", body: "" } });
