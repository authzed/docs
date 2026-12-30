"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useConfig } from "nextra-theme-docs";
import { Anchor } from "nextra/components";
import { importPagefind } from "nextra/components/search";
import { InformationCircleIcon, SpinnerIcon } from "nextra/icons";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FEATURED_PAGES } from "@/lib/featured-pages";
import { cn } from "@/lib/utils";

const SearchIcon = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    aria-hidden="true"
    className={cn("shrink-0", className)}
  >
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);

type SubResult = { title: string; url: string; excerpt: string };
type PageResult = { url: string; meta: { title: string }; sub_results: SubResult[] };
type Pagefind = {
  search(query: string): Promise<{ results: { data(): Promise<PageResult> }[] }>;
};
/* What the last finished search found; no `pages` means it failed. */
type SearchResult = { term: string; pages?: PageResult[] };

/* Load the index once and have every search wait on the same promise:
   `importPagefind` sets `window.pagefind` before it finishes initializing. */
let indexReady: Promise<void> | undefined;
function loadIndex() {
  indexReady ??= importPagefind().catch((error) => {
    indexReady = undefined; // let the next search retry
    throw error;
  });
  return indexReady;
}

async function searchDocs(query: string): Promise<PageResult[]> {
  await loadIndex();
  const { pagefind } = window as unknown as { pagefind: Pagefind };
  const response = await pagefind.search(query);
  const pages = await Promise.all(response.results.map((r) => r.data()));
  return pages.map((page) => ({
    ...page,
    // Pagefind indexes the built .html files; the site serves clean URLs.
    sub_results: page.sub_results.map((r) => ({
      ...r,
      url: r.url.replace(/\.html(?=#|$)/, ""),
    })),
  }));
}

/* The same pages, titles and destinations as the navbar links. */
function useTopLevelPages() {
  return useConfig()
    .normalizePagesResult.topLevelNavbarItems.filter(
      (page) => page.type !== "menu" && !("display" in page && page.display === "hidden"),
    )
    .map((page) => ({
      title: page.title,
      route: page.route,
      url:
        ("firstChildRoute" in page && !("frontMatter" in page) && page.firstChildRoute) ||
        ("href" in page && page.href) ||
        page.route,
    }));
}

type RecentPage = { title: string; url: string };
const RECENT_KEY = "docs-recent-pages";
const RECENT_SHOWN = 3;
/* Stored beyond what's shown, since the current page and any "Go to" pages are
   dropped from the list. */
const RECENT_STORED = 10;

/* Kept only in this browser. Storage can be blocked, full or hand-edited; the
   dialog then just has no recent pages. */
function readRecentPages(): RecentPage[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter(
      (p) => typeof p?.title === "string" && typeof p?.url === "string" && /^\/[^/]/.test(p.url),
    );
  } catch {
    return [];
  }
}

function saveRecentPage(page: RecentPage) {
  const others = readRecentPages().filter((p) => p.url !== page.url);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([page, ...others].slice(0, RECENT_STORED)));
  } catch {}
}

const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

const DEBOUNCE_MS = 300;

/* The docs search: a navbar button (an icon until there's room for a field)
   and ⌘K, both opening one dialog. */
export function DocsSearch() {
  const router = useRouter();
  const topLevelPages = useTopLevelPages();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult>();
  const [shortcut, setShortcut] = useState("");
  const [recentPages, setRecentPages] = useState<RecentPage[]>([]);

  const [highlighted, setHighlighted] = useState("");
  const navigating = useRef(false);

  const term = query.trim();
  const pending = result?.term !== term;

  // New results start with the first one highlighted. Left to itself, cmdk keeps
  // the old highlight, even when that result is gone.
  useEffect(() => {
    const first = result?.pages?.[0]?.sub_results[0];
    if (first) setHighlighted(first.url);
  }, [result]);

  // Record each docs page visited (not the home, 404s or internal pages).
  const pathname = usePathname();
  const pageTitle = useConfig().normalizePagesResult.activePath.at(-1)?.title;
  const inDocs = topLevelPages.some(
    ({ route }) => pathname === route || pathname.startsWith(`${route}/`),
  );
  useEffect(() => {
    if (inDocs && typeof pageTitle === "string") {
      saveRecentPage({ title: pageTitle, url: pathname });
    }
  }, [inDocs, pageTitle, pathname]);

  const onOpenChange = (next: boolean) => {
    if (next) {
      const skip = new Set([pathname, ...topLevelPages.map((p) => p.url)]);
      setRecentPages(
        readRecentPages()
          .filter((p) => !skip.has(p.url))
          .slice(0, RECENT_SHOWN),
      );
    }
    setOpen(next);
    setQuery("");
    setResult(undefined);
  };

  useEffect(() => {
    if (!term) return;
    let stale = false;
    const timer = setTimeout(() => {
      searchDocs(term).then(
        (pages) => {
          if (!stale) setResult({ term, pages });
        },
        () => {
          if (!stale) setResult({ term });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [term]);

  useEffect(() => {
    setShortcut(isMac() ? "⌘K" : "Ctrl K");
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Only ⌘ on a Mac, where Ctrl+K deletes to the end of the line.
      const modifier = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const commandK = e.key.toLowerCase() === "k" && modifier && !e.shiftKey && !e.altKey;
      const slash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey;
      if (open ? !commandK : !commandK && !slash) return;
      const el = document.activeElement as HTMLElement | null;
      if (!open && (el?.isContentEditable || el?.matches("input, select, textarea"))) return;
      e.preventDefault();
      if (!e.repeat) onOpenChange(!open); // holding the keys must not toggle it
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, pathname]); // onOpenChange reads the current page

  const goTo = (url: string) => {
    navigating.current = true;
    onOpenChange(false);
    router.push(url);
  };

  let content: ReactNode;
  if (!term) {
    content = (
      <CommandList key="pages" label="Pages" className={LIST_CLASS}>
        <PageGroup heading="Recently visited" pages={recentPages} onSelect={goTo} />
        <PageGroup
          heading="Featured"
          // Leave out pages already listed as recent.
          pages={FEATURED_PAGES.filter((p) => !recentPages.some((r) => r.url === p.url))}
          onSelect={goTo}
        />
        <PageGroup heading="Go to" pages={topLevelPages} onSelect={goTo} />
      </CommandList>
    );
  } else if (result?.pages?.length) {
    content = (
      // While a newer search runs, keep the old results up, but dimmed and inert.
      // A new key per search scrolls the list back to the top.
      <CommandList
        key={`results:${result.term}`}
        label="Search results"
        aria-busy={pending}
        className={cn(LIST_CLASS, pending && "pointer-events-none opacity-60")}
      >
        {result.pages.map((page) => (
          <CommandGroup key={page.url} heading={page.meta.title}>
            {page.sub_results.map((r) => (
              <ResultItem key={r.url} url={r.url} onSelect={(url) => !pending && goTo(url)}>
                <span className="block text-base leading-5 font-semibold">{r.title}</span>
                <span
                  className="mt-1 block text-sm leading-[1.35rem] text-muted-foreground contrast-more:dark:text-gray-50 [&_mark]:bg-[color-mix(in_oklab,var(--x-color-primary-600)_80%,transparent)] [&_mark]:text-white"
                  // Pagefind escapes the page text and adds only <mark>.
                  dangerouslySetInnerHTML={{ __html: r.excerpt }}
                />
              </ResultItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    );
  } else {
    const failed = !pending && !result?.pages;
    content = (
      <p
        role="status"
        className={cn(
          "flex min-h-28 items-center justify-center gap-2 px-8 text-sm",
          failed ? "text-red-500" : "text-muted-foreground",
        )}
      >
        {pending && <SpinnerIcon height="20" className="shrink-0 animate-spin" />}
        {failed && <InformationCircleIcon height="1.25em" className="shrink-0" />}
        {pending ? "Loading…" : failed ? "Search is unavailable right now." : "No results found."}
      </p>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        aria-label="Search documentation"
        // The negative margin gives the icon a finger-sized target without
        // widening the bar.
        className="x:focus-visible:nextra-focus -m-2.5 flex cursor-pointer items-center rounded-lg p-2.5 xl:m-0 xl:w-64 xl:bg-black/5 xl:px-3 xl:py-1.5 xl:text-sm xl:text-gray-600 xl:dark:bg-gray-50/10 xl:dark:text-gray-400"
      >
        <SearchIcon className="size-6 xl:hidden" />
        <span className="hidden grow text-left xl:block">Search documentation…</span>
        <kbd className="hidden h-5 items-center rounded border border-border bg-popover px-1.5 font-mono text-[11px] xl:flex">
          {shortcut}
        </kbd>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        // Closing normally returns focus to the search button. Not after picking
        // a result: Nextra keeps headings clear of the navbar only while nothing
        // has focus, so the one we're going to would end up hidden behind it.
        onCloseAutoFocus={(e) => {
          if (navigating.current) e.preventDefault();
          navigating.current = false;
        }}
        className="top-4 max-w-[min(576px,calc(100%-2rem))] overflow-hidden rounded-xl md:top-[15vh]"
      >
        <DialogTitle className="sr-only">Search documentation</DialogTitle>
        <Command
          shouldFilter={false}
          label="Search documentation"
          value={highlighted}
          onValueChange={setHighlighted}
          vimBindings={false} // these take over Ctrl+K, among others
        >
          <div className="flex items-center gap-3 border-b border-border px-5">
            <SearchIcon className="size-4 text-muted-foreground" />
            <CommandInput
              // 16px text: iOS Safari zooms the page into anything smaller.
              className="h-13 min-w-0 grow text-base"
              placeholder="Search documentation…"
              value={query}
              onValueChange={setQuery}
            />
            <DialogClose
              aria-label="Close search"
              className="x:focus-visible:nextra-focus -mr-2 cursor-pointer rounded-md p-2 text-muted-foreground"
            >
              <kbd className="flex h-5 items-center rounded border border-border px-1.5 font-mono text-[11px]">
                Esc
              </kbd>
            </DialogClose>
          </div>
          {content}
        </Command>
        <div className="flex gap-5 border-t border-border px-5 py-3 text-sm text-muted-foreground">
          <Anchor href="https://authzed.com/discord" className={FOOTER_LINK_CLASS}>
            Ask on Discord
          </Anchor>
          <Anchor href="https://authzed.com/blog" className={FOOTER_LINK_CLASS}>
            AuthZed blog
          </Anchor>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* Short enough on phones to stay clear of the on-screen keyboard. */
const LIST_CLASS = "nextra-scrollbar max-h-[min(400px,45dvh)] py-2.5 md:max-h-[min(480px,60vh)]";

const FOOTER_LINK_CLASS =
  "x:focus-visible:nextra-focus rounded-sm underline-offset-4 hover:text-popover-foreground hover:underline";

function PageGroup({
  heading,
  pages,
  onSelect,
}: {
  heading: string;
  pages: { title: ReactNode; url: string }[];
  onSelect: (url: string) => void;
}) {
  if (!pages.length) return null;
  return (
    <CommandGroup heading={heading}>
      {pages.map((page) => (
        <ResultItem
          key={page.url}
          // The highlight is tracked by this, and a page can be in two groups.
          value={`${heading}:${page.url}`}
          url={page.url}
          onSelect={onSelect}
        >
          <span className="block text-base leading-5 font-semibold">{page.title}</span>
        </ResultItem>
      ))}
    </CommandGroup>
  );
}

function ResultItem({
  url,
  value = url,
  onSelect,
  children,
}: {
  url: string;
  value?: string;
  onSelect: (url: string) => void;
  children: ReactNode;
}) {
  /* A plain click is handled by the item's onSelect; a modified click keeps the
     browser's open-in-new-tab behavior and leaves the dialog open. */
  const onClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) e.stopPropagation();
    else e.preventDefault();
  };
  return (
    <CommandItem value={value} onSelect={() => onSelect(url)} className="p-0">
      <Link
        href={url}
        prefetch={false}
        tabIndex={-1}
        onClick={onClick}
        className="block px-2.5 py-2 break-words"
      >
        {children}
      </Link>
    </CommandItem>
  );
}
