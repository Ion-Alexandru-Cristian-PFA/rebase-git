import { Popover } from "@base-ui/react/popover";
import {
  IconChevronDown,
  IconCode,
  IconFolder,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { Input } from "#web/components/ui/input.tsx";
import {
  HistorySearchResults,
  searchResultId,
} from "#web/features/history-search/history-search-results.tsx";
import {
  type CodeSearchScope,
  type OpenCommitResult,
  type SearchMode,
  useHistorySearch,
} from "#web/features/history-search/use-history-search.ts";
import type { HistorySnapshot } from "#web/features/repository-history/history-worker-protocol.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import {
  ShortcutKeys,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";

const modes = [
  { value: "Commits", label: "Commits", Icon: IconSearch },
  { value: "Code", label: "Changed lines", Icon: IconCode },
] as const;

export function RepositoryHistorySearchControls({
  history,
  snapshot,
  onNavigate,
  onClear,
  code,
  offline = false,
}: {
  readonly history: RepositoryHistory;
  readonly snapshot: HistorySnapshot;
  readonly onNavigate: OpenCommitResult;
  readonly onClear: () => void;
  readonly code: CodeSearchScope;
  readonly offline?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const [opened, setOpened] = useState(false);
  const search = useHistorySearch(
    history,
    snapshot,
    opened,
    onNavigate,
    code,
    onClear,
  );
  const query = `${search.mode}\0${search.text}\0${search.path}`;
  const [highlight, setHighlight] = useState<{ query: string; oid: string }>();
  const highlighted =
    highlight?.query === query
      ? search.commits.findIndex(({ oid }) => oid === highlight.oid)
      : -1;
  const codeMode = search.mode === "Code";
  const running = codeMode && search.loading;
  const open = () => {
    setOpened(true);
    input.current?.focus();
  };
  const close = () => {
    setOpened(false);
    input.current?.focus();
  };
  useShortcut("search", input, () => {
    input.current?.select();
    open();
  });
  const moveHighlight = (step: 1 | -1) => {
    const from = highlighted < 0 ? search.selected : highlighted;
    const index = Math.min(
      Math.max(from < 0 && step < 0 ? 0 : from + step, 0),
      search.commits.length - 1,
    );
    const oid = search.commits[index]?.oid;
    if (oid !== undefined) setHighlight({ query, oid });
    if (index >= search.commits.length - 3) search.loadMore();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!opened) search.clear();
      close();
    }
    if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      event.target instanceof HTMLInputElement &&
      search.commits.length > 0
    ) {
      event.preventDefault();
      setOpened(true);
      moveHighlight(event.key === "ArrowDown" ? 1 : -1);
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
      if (showPopup && highlighted >= 0 && !event.shiftKey) {
        if (busy) return;
        search.navigate(highlighted);
        setHighlight(undefined);
        setOpened(false);
        return;
      }
      setHighlight(undefined);
      if (event.shiftKey) search.previous();
      else search.next();
      if (codeMode || (!busy && counted)) setOpened(false);
    }
  };
  const busy = search.navigating || (!codeMode && search.loading);
  const showPopup =
    opened &&
    (codeMode ||
      (search.text.trim() !== "" &&
        (!search.loading || search.commits.length > 0)));
  const partial = !search.complete && search.commits.length > 0;
  const counted = search.commits.length > 0;
  const Mode = codeMode ? IconCode : IconSearch;
  const placeholder = codeMode ? "Search changed lines" : "Search history";

  return (
    <>
      <div className="@container/search relative min-w-32 max-w-64 flex-1">
        <DropdownMenu
          onOpenChangeComplete={(menuOpen) => {
            if (!menuOpen) input.current?.focus();
          }}
        >
          <DropdownMenuTrigger
            aria-label={`Search mode, ${codeMode ? "Changed lines" : "Commits"}`}
            className="absolute inset-y-0 left-0 z-10 flex items-center gap-0.5 rounded-l-control pr-1 pl-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-primary data-popup-open:text-foreground"
          >
            <Mode
              aria-hidden="true"
              className={`size-3.5 ${codeMode ? "text-primary" : ""}`}
            />
            <IconChevronDown aria-hidden="true" className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-44">
            <DropdownMenuRadioGroup
              onValueChange={(mode: SearchMode) => {
                search.setMode(mode);
                setOpened(true);
              }}
              value={search.mode}
            >
              {modes.map(({ value, label, Icon }) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden="true" />
                    {label}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Input
          aria-activedescendant={
            showPopup && highlight !== undefined && highlighted >= 0
              ? searchResultId(resultsId, highlight.oid)
              : undefined
          }
          aria-controls={showPopup ? resultsId : undefined}
          aria-expanded={showPopup}
          aria-busy={busy || running}
          aria-haspopup="dialog"
          aria-keyshortcuts={shortcutAria("search")}
          aria-label={placeholder}
          className={`h-7 pl-11 pr-7 text-control ${counted ? "@min-[11rem]/search:pr-18" : ""}`}
          maxLength={256}
          onKeyDown={onKeyDown}
          onChange={(event) => {
            search.setText(event.target.value);
            setOpened(true);
          }}
          onClick={() => setOpened(true)}
          placeholder={placeholder}
          ref={input}
          type="text"
          role="searchbox"
          value={search.text}
        />
        <span className="absolute inset-y-0 right-0 flex items-center">
          {counted ? (
            <span className="hidden text-meta text-muted-foreground @min-[11rem]/search:inline">
              {search.selected >= 0 ? `${search.selected + 1}/` : ""}
              {search.commits.length}
              {search.limited || search.cursor !== undefined ? "+" : ""}
            </span>
          ) : null}
          {search.text === "" && (!codeMode || search.path === "") ? (
            <ShortcutKeys
              className="pointer-events-none hidden pr-2.5 text-muted-foreground @min-[13rem]/search:inline"
              name="search"
            />
          ) : (
            <button
              type="button"
              aria-label="Clear history search"
              className="grid h-full w-7 place-items-center rounded-r-control text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-primary"
              onClick={() => {
                search.clear();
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
        <Popover.Root open onOpenChange={setOpened}>
          <Popover.Portal>
            <Popover.Positioner
              anchor={input}
              align="end"
              className="z-50"
              sideOffset={5}
            >
              <Popover.Popup
                aria-label="History search results"
                className="w-[min(36rem,calc(100vw-1rem))] elevation-menu outline-none"
                finalFocus={input}
                id={resultsId}
                initialFocus={false}
                onKeyDown={onKeyDown}
              >
                {codeMode ? (
                  <div className="relative border-border border-b p-2">
                    <IconFolder
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      aria-label="Path"
                      className="h-7 pl-7 text-control"
                      maxLength={4_096}
                      onChange={(event) => search.setPath(event.target.value)}
                      placeholder="All files"
                      type="text"
                      value={search.path}
                    />
                  </div>
                ) : null}
                <HistorySearchResults
                  key={query}
                  commits={search.commits}
                  files={search.files}
                  refTargets={snapshot.refTargets}
                  text={codeMode ? "" : search.text}
                  id={resultsId}
                  selected={highlighted < 0 ? search.selected : highlighted}
                  busy={busy}
                  onNavigate={(index) => {
                    setHighlight(undefined);
                    setOpened(false);
                    search.navigate(index);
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
                    <p className="px-2 py-3 text-body text-muted-foreground">
                      {codeMode && /\p{Lu}/u.test(search.text)
                        ? "No matches. Capitals must match exactly."
                        : codeMode || search.complete
                          ? "No matches."
                          : snapshot.synchronization === "syncing" ||
                              snapshot.synchronization === "complete"
                            ? "No matches yet. Still loading history…"
                            : "No matches in the history loaded so far."}
                    </p>
                  ) : null}
                  {search.error === undefined ? null : (
                    <div className="px-2 py-2 text-body">
                      <p role="alert">{search.error}</p>
                      <Button
                        className="mt-1 text-control"
                        onClick={search.retry}
                        size="xs"
                        variant="ghost"
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                </div>
                {search.progress === undefined && !search.stopped ? null : (
                  <div className="flex items-center gap-3 border-border border-t py-1 pr-1 pl-3">
                    {search.stopped ? (
                      <span className="flex-1 text-body text-muted-foreground">
                        Search stopped
                      </span>
                    ) : (
                      <progress
                        aria-label="Code search progress"
                        className="h-0.5 flex-1 appearance-none overflow-hidden rounded-full bg-border [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-primary"
                        max={100}
                        value={search.progress}
                      />
                    )}
                    <Button
                      className="text-control"
                      onClick={search.stopped ? search.retry : search.stop}
                      size="xs"
                      variant="ghost"
                    >
                      {search.stopped ? "Search again" : "Stop"}
                    </Button>
                  </div>
                )}
                {search.limited || (!codeMode && (offline || partial)) ? (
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
