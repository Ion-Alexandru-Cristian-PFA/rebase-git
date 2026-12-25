import { Virtualizer } from "@pierre/diffs/react";
import {
  memo,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChangedLines } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  diffScroller,
  diffVirtualizerConfig,
} from "#web/features/file-diff/diff-content.tsx";
import { TopControls } from "#web/features/file-diff/diff-display-controls.tsx";
import { diffReveals } from "#web/features/file-diff/diff-reveal.ts";
import { useListener } from "#web/lib/listener-bus.ts";

const scrollKeys = new Set(["PageDown", "PageUp", "Home", "End"]);

export interface StackedFile {
  readonly key: string;
  readonly path: string;
  readonly lines: ChangedLines;
}

export interface FilePlace {
  readonly active: boolean;
  readonly top: boolean;
  readonly chosen: boolean;
}

export function DiffStack<File extends StackedFile>(props: {
  readonly label: string;
  readonly files: readonly File[];
  readonly active: string;
  readonly onActive: (file: File) => void;
  readonly divider?: { readonly above: string; readonly content: ReactNode };
  readonly children: (file: File, place: FilePlace) => ReactNode;
}) {
  return (
    <section
      aria-label={props.label}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-repository"
    >
      <Virtualizer
        className={`${diffScroller} relative min-h-0 flex-1 [scrollbar-gutter:stable]`}
        config={diffVirtualizerConfig}
      >
        <StackedFiles {...props} />
      </Virtualizer>
    </section>
  );
}

function StackedFiles<File extends StackedFile>({
  files,
  active,
  onActive,
  divider,
  children,
}: Parameters<typeof DiffStack<File>>[0]) {
  const content = useRef<HTMLDivElement>(null);
  const [followed, setFollowed] = useState<string>();
  if (followed !== undefined && followed !== active) setFollowed(undefined);
  const place = useRef({
    pinned: true,
    scrolling: false,
    top: 0,
    height: 0,
  });
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  const [topKey, setTopKey] = useState<string>();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const controls = useMemo(() => ({ slot, setSlot }), [slot]);
  const top = files.some(({ key }) => key === topKey) ? topKey : files[0]?.key;
  const activate = (file: File) => {
    if (file.key === active) return;
    setFollowed(file.key);
    place.current.pinned = false;
    onActive(file);
  };
  const align = useEffectEvent((keepRevealed = false) => {
    const scroller = scrollerOf(content.current);
    const file =
      content.current?.children[files.findIndex(({ key }) => key === active)];
    if (scroller === undefined || file === undefined) return;
    const revealed =
      scroller.scrollTop > place.current.top + 1 && topIn(scroller, file) < -1;
    if (keepRevealed && revealed) return;
    scroller.scrollTop += topIn(scroller, file);
    place.current.top = scroller.scrollTop;
    place.current.height = scroller.scrollHeight;
  });
  const pin = useEffectEvent(() => {
    place.current.pinned = true;
    place.current.scrolling = false;
    align();
  });
  const settle = useEffectEvent((active: string) => {
    if (followed !== active) pin();
  });
  useLayoutEffect(() => settle(active), [active]);
  useListener(diffReveals, (key) => {
    if (key !== active) return;
    setFollowed(undefined);
    pin();
  });
  const follow = useEffectEvent((scroller: HTMLElement) => {
    const list = content.current;
    if (list === null) return;
    const first = files[fileAtTop(scroller, list)];
    setTopKey(first?.key);
    const { pinned, scrolling, top, height } = place.current;
    const settling = !scrolling && scroller.scrollHeight !== height;
    if (pinned && (settling || Math.abs(scroller.scrollTop - top) <= 1)) return;
    place.current.pinned = false;
    if (!scrolling) return;
    const atEnd =
      scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    const file = atEnd ? files.at(-1) : first;
    if (file !== undefined) activate(file);
  });
  useEffect(() => {
    const list = content.current;
    const scroller = scrollerOf(list);
    if (list === null || scroller === undefined) return;
    const keys = new Map(
      files.map(({ key }, index) => [list.children[index], key]),
    );
    const observer = new IntersectionObserver(
      (records) => {
        const near = records.flatMap(({ isIntersecting, target }) => {
          if (!isIntersecting) return [];
          observer.unobserve(target);
          return keys.get(target) ?? [];
        });
        setRead((known) =>
          near.every((key) => known.has(key))
            ? known
            : new Set([...known, ...near]),
        );
      },
      { root: scroller, rootMargin: "100% 0px" },
    );
    for (const article of list.children) observer.observe(article);
    return () => observer.disconnect();
  }, [files]);
  const enter = useEffectEvent(({ target }: Event) => {
    if ((target as Element).closest("[data-top-controls]") !== null) return;
    const index = [...(content.current?.children ?? [])].findIndex((article) =>
      article.contains(target as Node),
    );
    const file = files[index];
    if (file !== undefined) activate(file);
  });
  useEffect(() => {
    const list = content.current;
    const scroller = scrollerOf(list);
    if (list === null || scroller === undefined) return;
    const onEnter = (event: Event) => enter(event);
    const scrolls = (scrolling: boolean) => {
      place.current.scrolling = scrolling;
    };
    const onWheel = () => scrolls(true);
    const onPointerDown = ({ target }: Event) => scrolls(target === scroller);
    const onKeyDown = ({ key, target }: KeyboardEvent) =>
      scrolls(
        scrollKeys.has(key) ||
          ((key === "ArrowDown" || key === "ArrowUp") &&
            target instanceof Element &&
            scroller.contains(target) &&
            target.closest("[role=listbox], input") === null),
      );
    const onScroll = () => follow(scroller);
    const onPress = (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const button = (event.target as Element).closest("button");
      if (button === null || !isCovered(button, scroller)) return;
      event.preventDefault();
      event.stopPropagation();
      button.scrollIntoView({ block: "center" });
    };
    const observer = new ResizeObserver(() => {
      if (place.current.pinned) align(true);
    });
    observer.observe(list);
    list.addEventListener("pointerdown", onEnter, true);
    list.addEventListener("focusin", onEnter);
    list.addEventListener("keydown", onPress, true);
    scroller.addEventListener("wheel", onWheel, { passive: true });
    scroller.addEventListener("touchmove", onWheel, { passive: true });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      observer.disconnect();
      list.removeEventListener("pointerdown", onEnter, true);
      list.removeEventListener("focusin", onEnter);
      list.removeEventListener("keydown", onPress, true);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("touchmove", onWheel);
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);
  return (
    <TopControls value={controls}>
      <div ref={content}>
        {files.map((file) => {
          const current = file.key === active;
          return (
            <StackedArticle
              current={current}
              divider={
                divider?.above === file.key ? divider.content : undefined
              }
              file={file}
              key={file.key}
            >
              {current || read.has(file.key)
                ? children(file, {
                    active: current,
                    top: file.key === top,
                    chosen: current && followed !== file.key,
                  })
                : null}
            </StackedArticle>
          );
        })}
      </div>
    </TopControls>
  );
}

const StackedArticle = memo(function StackedArticle({
  children,
  current,
  divider,
  file,
}: {
  readonly children: ReactNode;
  readonly current: boolean;
  readonly divider: ReactNode;
  readonly file: StackedFile;
}) {
  return (
    <article
      aria-current={current || undefined}
      aria-label={file.path}
      className="[&+&]:border-border [&+&]:border-t"
    >
      {divider}
      {children ?? <UnreadDiff lines={file.lines} />}
    </article>
  );
});

export function UnreadDiff({ lines }: { readonly lines: ChangedLines }) {
  return <div aria-hidden="true" style={{ height: estimatedHeight(lines) }} />;
}

function estimatedHeight(lines: ChangedLines) {
  return 20 * (lines === null ? 4 : lines.added + lines.removed + 6);
}

function scrollerOf(content: HTMLElement | null) {
  return content?.closest<HTMLElement>(`.${diffScroller}`) ?? undefined;
}

function isCovered(button: Element, scroller: HTMLElement) {
  const { top, bottom } = button.getBoundingClientRect();
  const shown = scroller.getBoundingClientRect();
  const middle = (top + bottom) / 2;
  const header = button.closest("article")?.querySelector("[data-diff-header]");
  const covered =
    header == null || header.contains(button)
      ? shown.top
      : Math.max(shown.top, header.getBoundingClientRect().bottom);
  return middle < covered || middle > shown.bottom;
}

function topIn(scroller: HTMLElement, file: Element) {
  return (
    file.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  );
}

function fileAtTop(scroller: HTMLElement, list: HTMLElement) {
  let first = 0;
  let last = list.children.length - 1;
  while (first < last) {
    const middle = Math.ceil((first + last) / 2);
    const file = list.children[middle];
    if (file !== undefined && topIn(scroller, file) <= 1) first = middle;
    else last = middle - 1;
  }
  return first;
}
