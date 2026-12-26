import { Popover } from "@base-ui/react/popover";
import {
  IconAlignLeft,
  IconChevronDown,
  IconCode,
  IconFolder,
  IconFolderCode,
  IconGitBranch,
  IconSearch,
  IconUser,
  IconX,
} from "@tabler/icons-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { Input } from "#web/components/ui/input.tsx";
import {
  HistorySearchResults,
  searchResultId,
} from "#web/features/history-search/history-search-results.tsx";
import {
  type OpenCommitResult,
  type SearchMode,
  useHistorySearch,
} from "#web/features/history-search/use-history-search.ts";
import {
  hasField,
  parseSearchTokens,
  searchByField,
  withoutField,
} from "#web/features/repository-history/history-search.ts";
import type { HistorySnapshot } from "#web/features/repository-history/history-worker-protocol.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import {
  isReachable,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { revealHiddenOption } from "#web/lib/reveal-option.ts";

const modes = {
  Commits: {
    label: "Commits",
    placeholder: "Search history",
    Icon: IconSearch,
  },
  Messages: {
    label: "Full messages",
    placeholder: "Search full messages",
    Icon: IconAlignLeft,
  },
  Code: {
    label: "Changed lines",
    placeholder: "Search changed lines",
    Icon: IconCode,
  },
} as const;

const searchModes = ["Commits", "Messages", "Code"] as const;

const fields = [
  { label: "Author", field: "author", Icon: IconUser },
  { label: "Branch tip or tag", field: "ref", Icon: IconGitBranch },
] as const;

export function RepositoryHistorySearchControls({
  history,
  snapshot,
  onNavigate,
  onClear,
  onLeave,
  offline = false,
}: {
  readonly history: RepositoryHistory;
  readonly snapshot: HistorySnapshot;
  readonly onNavigate: OpenCommitResult;
  readonly onClear: () => void;
  readonly onLeave?: () => void;
  readonly offline?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const [opened, setOpened] = useState(false);
  const [highlight, setHighlight] = useState<{ query: string; oid: string }>();
  const search = useHistorySearch(
    history,
    snapshot,
    opened,
    highlight?.oid,
    onNavigate,
    onClear,
  );
  const query = `${search.mode}\0${search.text}\0${search.path}`;
  const highlighted =
    highlight?.query === query
      ? search.commits.findIndex(({ oid }) => oid === highlight.oid)
      : -1;
  const shownIndex =
    highlighted < 0 ? Math.max(search.selected, 0) : highlighted;
  const shownResult = search.commits[shownIndex];
  const { mode } = search;
  const onServer = mode !== "Commits";
  const found = search.commits.length > 0;
  const running = onServer && search.loading;
  const [queued, setQueued] = useState<string>();
  const openQueued = useEffectEvent(() => {
    setQueued(undefined);
    if (queued !== query || !opened || !found) return;
    search.navigate(shownIndex, { keepFocus: true });
    setOpened(false);
  });
  const answered = !search.loading || (onServer && found);
  useEffect(() => {
    if (queued !== undefined && answered) openQueued();
  }, [queued, answered]);
  const opener = useRef<Element>(null);
  const open = () => {
    setOpened(true);
    input.current?.focus();
  };
  const settle = () => {
    setHighlight(undefined);
    setQueued(undefined);
  };
  const dismiss = () => {
    setOpened(false);
    settle();
  };
  const leave = () => {
    const from = opener.current;
    opener.current = null;
    if (from instanceof HTMLElement && isReachable(from)) from.focus();
    else onLeave?.();
  };
  useShortcut("search", input, () => {
    const from = document.activeElement;
    if (from !== input.current && from !== document.body) opener.current = from;
    input.current?.select();
    open();
  });
  const chosen = useRef<"mode" | "field">(undefined);
  const moveHighlight = (step: number) => {
    const count = search.commits.length;
    const index =
      !search.knowsAll() || Math.abs(step) > 1
        ? Math.min(Math.max(shownIndex + step, 0), count - 1)
        : (shownIndex + step + count) % Math.max(count, 1);
    const oid = search.commits[index]?.oid;
    if (oid !== undefined) setHighlight({ query, oid });
    if (index >= search.commits.length - 3) search.loadMore();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.repeat && (event.key === "Enter" || event.key === "Escape")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const modified =
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    const step = modified
      ? undefined
      : { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[event.key];
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      input.current?.focus();
      if (showPopup) return;
      search.clear();
      leave();
    }
    if (
      step !== undefined &&
      event.target instanceof HTMLInputElement &&
      search.commits.length > 0
    ) {
      event.preventDefault();
      setOpened(true);
      moveHighlight(step);
    }
    if (
      event.key === "Enter" &&
      event.target instanceof HTMLInputElement &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (highlighted >= 0 && busy) return;
      if (
        showPopup &&
        shownResult !== undefined &&
        revealHiddenOption(
          document.getElementById(searchResultId(resultsId, shownResult.oid)),
        )
      )
        return;
      setHighlight(undefined);
      if (search.loading && !found && !event.shiftKey) {
        setOpened(true);
        setQueued(query);
        return;
      }
      if (event.shiftKey) search.previous(showPopup ? shownIndex : undefined);
      else if (showPopup) search.navigate(shownIndex, { keepFocus: true });
      else search.next();
      if (!busy && found) setOpened(false);
    }
  };
  const busy = search.navigating || search.searching;
  const typed = onServer
    ? search.text.trim() !== ""
    : parseSearchTokens(search.text).length > 0;
  const showPopup =
    opened &&
    (mode === "Code" ||
      (typed && (onServer || !search.loading || search.commits.length > 0)));
  const partial = !search.complete && search.commits.length > 0;
  const { Icon, label: modeName, placeholder } = modes[mode];
  const inPath = mode === "Code" && search.path.trim() !== "";
  const Mode = inPath ? IconFolderCode : Icon;
  const position = showPopup ? shownIndex : search.selected;
  const at = position >= 0 ? (position + 1).toLocaleString() : "";
  const total = `${(search.total ?? search.commits.length).toLocaleString()}${
    search.limited ||
    (onServer && partial) ||
    (search.cursor !== undefined && search.total === undefined)
      ? "+"
      : ""
  }`;

  return (
    <>
      <div className="@container/search relative min-w-32 max-w-64 flex-1">
        <DropdownMenu
          onOpenChangeComplete={(menuOpen) => {
            if (menuOpen || chosen.current === undefined) return;
            const inField = chosen.current === "field";
            chosen.current = undefined;
            const end = search.text.length - (inField ? 1 : 0);
            const start = onServer && hasField(search.text) ? 0 : end;
            input.current?.focus();
            input.current?.setSelectionRange(start, end);
          }}
        >
          <DropdownMenuTrigger
            aria-label={`Search mode, ${modeName}${inPath ? ` in ${search.path.trim()}` : ""}`}
            className="absolute inset-y-0 left-0 z-10 flex items-center gap-0.5 rounded-l-control pr-1 pl-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-primary data-popup-open:bg-accent data-popup-open:text-foreground"
          >
            <Mode
              aria-hidden="true"
              className={`size-3.5 ${onServer ? "text-foreground" : ""}`}
            />
            <IconChevronDown aria-hidden="true" className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuRadioGroup
              onValueChange={(mode: SearchMode) => {
                search.setMode(mode);
                settle();
                setOpened(true);
              }}
              value={search.mode}
            >
              {searchModes.map((value) => {
                const { label, Icon } = modes[value];
                return (
                  <DropdownMenuRadioItem
                    key={value}
                    onClick={() => {
                      chosen.current = "mode";
                    }}
                    value={value}
                  >
                    <span className="flex items-center gap-2">
                      <Icon aria-hidden="true" />
                      {label}
                    </span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            {fields.map(({ label, field, Icon }) => (
              <DropdownMenuItem
                key={label}
                onClick={() => {
                  chosen.current = "field";
                  search.setMode("Commits");
                  search.setText(searchByField(field, search.text));
                  settle();
                  setOpened(true);
                }}
              >
                <Icon aria-hidden="true" />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Input
          aria-activedescendant={
            showPopup && shownResult !== undefined
              ? searchResultId(resultsId, shownResult.oid)
              : undefined
          }
          aria-controls={showPopup ? resultsId : undefined}
          aria-expanded={showPopup}
          aria-busy={busy || running}
          aria-haspopup="dialog"
          aria-keyshortcuts={shortcutAria("search")}
          aria-label={placeholder}
          className={`pl-11 pr-7 text-body ${found ? "@min-[11rem]/search:pr-[calc(var(--count)+2.25rem)]" : ""}`}
          maxLength={256}
          onKeyDown={onKeyDown}
          onChange={(event) => {
            search.setText(event.target.value);
            settle();
            setOpened(true);
          }}
          onClick={() => setOpened(true)}
          onBlur={({ currentTarget, relatedTarget }) => {
            const left =
              document.activeElement !== currentTarget &&
              currentTarget.parentElement?.contains(relatedTarget) !== true;
            if (left && !showPopup) dismiss();
          }}
          onPointerDown={({ currentTarget }) => {
            if (document.activeElement !== currentTarget) opener.current = null;
          }}
          placeholder={placeholder}
          ref={input}
          style={
            { "--count": `${at.length + total.length + 1}ch` } as CSSProperties
          }
          type="text"
          role="searchbox"
          value={search.text}
        />
        <span className="absolute inset-y-0 right-0 flex items-center">
          {found ? (
            <span className="hidden text-meta text-muted-foreground tabular-nums @min-[11rem]/search:inline">
              {at === "" ? null : (
                <>
                  <span className="font-medium text-foreground">{at}</span>/
                </>
              )}
              {total}
            </span>
          ) : null}
          {search.text === "" &&
          (mode !== "Code" || search.path === "") ? null : (
            <button
              type="button"
              aria-label="Clear history search"
              className="grid h-full w-7 place-items-center rounded-r-control text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-primary"
              onClick={() => {
                search.clear();
                settle();
                open();
              }}
            >
              <IconX aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </span>
      </div>
      <span className="sr-only" role="status">
        {search.loading
          ? "Searching"
          : search.navigating
            ? "Opening result"
            : ""}
      </span>
      {showPopup ? (
        <Popover.Root open onOpenChange={dismiss}>
          <Popover.Portal>
            <Popover.Positioner
              anchor={input}
              align="end"
              alignOffset={-36}
              className="z-50"
              sideOffset={5}
            >
              <Popover.Popup
                aria-label="History search results"
                className="w-[min(70rem,max(56rem,100vw-19rem),100vw-1rem)] elevation-menu border-input bg-sidebar pb-1.5 outline-none dark:border-border dark:bg-popover"
                finalFocus={() =>
                  document.activeElement === document.body
                    ? input.current
                    : false
                }
                id={resultsId}
                initialFocus={false}
                onKeyDown={onKeyDown}
              >
                {mode === "Code" ? (
                  <div className="relative border-border border-b p-2">
                    <IconFolder
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      aria-activedescendant={
                        shownResult === undefined
                          ? undefined
                          : searchResultId(resultsId, shownResult.oid)
                      }
                      aria-controls={resultsId}
                      aria-label="Path"
                      className="pl-7 text-body"
                      maxLength={4_096}
                      onChange={(event) => {
                        search.setPath(event.target.value);
                        settle();
                      }}
                      placeholder="File or folder"
                      type="text"
                      value={search.path}
                    />
                  </div>
                ) : null}
                <HistorySearchResults
                  key={query}
                  commits={search.commits}
                  matches={search.matches}
                  refTargets={snapshot.refTargets}
                  text={mode === "Code" ? "" : search.text}
                  phrase={mode === "Messages"}
                  id={resultsId}
                  selected={shownIndex}
                  onHighlight={(oid) => setHighlight({ query, oid })}
                  busy={busy}
                  onNavigate={(index) => {
                    setHighlight(undefined);
                    setOpened(false);
                    search.navigate(index, { keepFocus: false });
                  }}
                  onLoadMore={search.loadMore}
                />

                <div aria-busy={busy}>
                  {!busy &&
                  !running &&
                  !search.stopped &&
                  search.error === undefined &&
                  search.text.trim() !== "" &&
                  search.cursor === undefined &&
                  search.commits.length === 0 ? (
                    <div className="px-2 py-3 text-body text-muted-foreground">
                      {search.complete ||
                      (onServer && snapshot.synchronization === "complete")
                        ? "No matches."
                        : snapshot.synchronization === "syncing" ||
                            snapshot.synchronization === "complete"
                          ? "Still loading history…"
                          : "No matches so far."}
                    </div>
                  ) : null}
                  {search.error === undefined ? null : (
                    <div className="px-2 py-2 text-body">
                      <p role="alert">{search.error}</p>
                      <Button
                        className="mt-1 text-body"
                        onClick={search.retry}
                        size="xs"
                        variant="ghost"
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                </div>
                {!onServer &&
                !busy &&
                !found &&
                search.text.trim() !== "" &&
                !hasField(withoutField(search.text)) &&
                search.cursor === undefined ? (
                  <div className="flex gap-1 border-border border-t p-1">
                    {(["Messages", "Code"] as const).map((other) => (
                      <Button
                        className="text-muted-foreground"
                        key={other}
                        onClick={() => {
                          search.setMode(other);
                          input.current?.focus();
                        }}
                        size="xs"
                        variant="ghost"
                      >
                        {modes[other].placeholder}
                      </Button>
                    ))}
                  </div>
                ) : null}
                {search.progress === undefined && !search.stopped ? null : (
                  <div className="flex items-center gap-3 border-border border-t py-1 pr-1 pl-3">
                    {search.stopped ? (
                      <span className="flex-1 text-body text-muted-foreground">
                        Search stopped
                      </span>
                    ) : (
                      <progress
                        aria-label="Search progress"
                        className="h-0.5 flex-1 appearance-none overflow-hidden rounded-full bg-border [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-primary"
                        max={100}
                        value={search.progress}
                      />
                    )}
                    <Button
                      className="text-body"
                      onClick={search.stopped ? search.retry : search.stop}
                      size="xs"
                      variant="ghost"
                    >
                      {search.stopped ? "Search again" : "Stop"}
                    </Button>
                  </div>
                )}
                {search.limited || (!onServer && (offline || partial)) ? (
                  <div className="border-border border-t px-3 py-2 text-body text-muted-foreground">
                    {search.limited
                      ? `First ${search.commits.length.toLocaleString()} matches`
                      : [
                          offline ? "Offline" : undefined,
                          partial ? "Partial results" : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                  </div>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
    </>
  );
}
