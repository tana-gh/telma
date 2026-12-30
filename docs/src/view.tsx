import { For, type Rendered, Show, view } from "telmajs/dom";
import { RouterView } from "telmajs/router";
import { GitHubIcon, MenuIcon, ThemeIcon } from "./icons.tsx";
import { Logo } from "./logo.tsx";
import { type Heading, type Page, pageAt, routes, shown } from "./pages.ts";
import { menu, MenuDismissed, MenuPressed, ThemePressed } from "./scenarios.ts";
import { SearchButton, SearchDialog } from "./search-dialog.tsx";
import { NAVIGATION, REPOSITORY } from "./site.ts";
import { otherTheme } from "./state.ts";

/** Links are written before the articles are read, so check that there is one. */
function linkTo(path: string): string {
  if (!pageAt(path)) throw new Error(`There is no article for ${path}`);
  return routes.url(path);
}
const GROUPS = NAVIGATION.map(({ title, paths }) => ({ title, pages: paths.map((path) => pageAt(path)!) }));
const ORDER = GROUPS.flatMap((group) => group.pages);

const Header = view(({ ask, emit }) => (
  <header>
    <button
      type="button"
      class="menu-button round"
      aria-label="Menu"
      title="Menu"
      aria-expanded={ask(menu).step === "open"}
      aria-controls="sidebar"
      onClick={() => emit(MenuPressed)}
    >
      <MenuIcon />
    </button>
    <a class="brand" href={linkTo("/")}>
      <Logo />
    </a>
    <SearchButton />
    <nav aria-label="Main">
      <a href={linkTo("/quick-start")}>Quick Start</a>
      <a href={linkTo("/guide/overview")}>Guide</a>
      <a href={linkTo("/examples/checkout")}>Examples</a>
      <a href={linkTo("/api/app")}>API</a>
      <a class="github" href={REPOSITORY} aria-label="GitHub" title="GitHub">
        <GitHubIcon />
      </a>
    </nav>
    <button
      type="button"
      class="theme-button round"
      aria-label={`Switch to the ${ask(otherTheme)} theme`}
      title={`Switch to the ${ask(otherTheme)} theme`}
      onClick={() => emit(ThemePressed)}
    >
      <ThemeIcon />
    </button>
  </header>
));

const Sidebar = view(({ ask, emit }) => (
  <nav
    id="sidebar"
    aria-label="Pages"
    class={{ open: ask(menu).step === "open" }}
    onKeydown={(e) => e.key === "Escape" && emit(MenuDismissed)}
    // Without waiting for the next page, and even if the reader is already there.
    onClick={(e) => (e.target as Element).closest("a") && emit(MenuDismissed)}
  >
    <For each={GROUPS} key={(group) => group.title}>
      {(group) => (
        <section>
          <h2>{group().title}</h2>
          <For each={group().pages} key={(page) => page.path}>
            {(page) => (
              <a href={linkTo(page().path)} aria-current={ask(shown)?.path === page().path ? "page" : undefined}>
                {page().title}
              </a>
            )}
          </For>
        </section>
      )}
    </For>
    <a class="narrow-only" href={REPOSITORY}>
      GitHub
    </a>
  </nav>
));

/** Marks the link to the heading being read. This changes with every scroll, so it isn't kept in the state. */
function followReading(nav: HTMLElement): () => void {
  const update = () => {
    const links = [...nav.querySelectorAll("a")];
    const current = links.findLast((link) => {
      const heading = document.getElementById(decodeURIComponent(link.hash.slice(1)));
      return heading && heading.getBoundingClientRect().top < 120;
    });
    for (const link of links) {
      if (link === current) {
        if (link.hasAttribute("aria-current")) continue;
        link.setAttribute("aria-current", "location");
        const { offsetTop, offsetHeight } = link;
        if (offsetTop < nav.scrollTop || offsetTop + offsetHeight > nav.scrollTop + nav.clientHeight) {
          nav.scrollTop = offsetTop - nav.clientHeight / 2;
        }
      } else link.removeAttribute("aria-current");
    }
  };
  let requested = 0;
  const onScroll = () => {
    cancelAnimationFrame(requested);
    requested = requestAnimationFrame(update);
  };
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => {
    cancelAnimationFrame(requested);
    window.removeEventListener("scroll", onScroll);
  };
}

const Outline = view<{ headings: () => Heading[] }>((_, { headings }) => (
  <nav class="outline" aria-label="On this page" ref={followReading}>
    <h2>On this page</h2>
    <For each={headings()} key={(heading) => heading.id}>
      {(heading) => (
        <a class={`level-${heading().level}`} href={`#${heading().id}`}>
          {heading().text}
        </a>
      )}
    </For>
  </nav>
));

const Neighbors = view<{ path: string }>((_, { path }) => {
  const index = ORDER.findIndex((page) => page.path === path);
  const previous: Page | undefined = ORDER[index - 1];
  const next: Page | undefined = index < 0 ? undefined : ORDER[index + 1];
  return (
    <nav class="neighbors" aria-label="Previous and next page">
      <Show when={previous}>
        {(page) => (
          <a rel="prev" href={linkTo(page().path)}>
            <small>Previous</small>
            {page().title}
          </a>
        )}
      </Show>
      <Show when={next}>
        {(page) => (
          <a rel="next" href={linkTo(page().path)}>
            <small>Next</small>
            {page().title}
          </a>
        )}
      </Show>
    </nav>
  );
});

export const articlePageOf = (page: Page, Article: () => Rendered) => {
  const isHome = page.path === "/";
  return view(() => (
    <div class={isHome ? "home" : "page"}>
      <main id="content" tabindex={-1}>
        <Article />
        <Show when={!isHome}>
          <Neighbors path={page.path} />
        </Show>
        <Footer />
      </main>
      <Show when={!isHome}>
        <Outline headings={() => page.headings} />
      </Show>
    </div>
  ));
};

const Footer = view(() => (
  <footer>
    Telma is released under the <a href={`${REPOSITORY}/blob/main/LICENSE`}>MIT License</a>. This site also contains{" "}
    <a href={`${import.meta.env.BASE_URL}licenses.txt`} rel="external">
      other open source software
    </a>
    .
  </footer>
));

export const Missing = view(() => (
  <main id="content" class="missing" tabindex={-1}>
    <h1>Page not found</h1>
    <p>There is nothing at this address. It may have moved.</p>
    <p>
      <a href={linkTo("/")}>Go to the top page</a>
    </p>
  </main>
));

const LoadFailed = view<{ href: () => string }>((_, { href }) => (
  <p class="load-failed" role="alert">
    The page couldn't be loaded. {/* Leave it to the browser, since the site may have been updated. */}
    <a href={href()} rel="external">
      Reload
    </a>
  </p>
));

export const Layout = view(({ ask }) => (
  <>
    <a class="skip" href="#content">
      Skip to the content
    </a>
    <Header />
    <Show when={ask(routes.failed)}>{(page) => <LoadFailed href={() => routes.format(page())} />}</Show>
    <div class={["layout", { "at-home": ask(shown)?.path === "/" }]}>
      <Sidebar />
      <RouterView />
    </div>
    <SearchDialog />
  </>
));
