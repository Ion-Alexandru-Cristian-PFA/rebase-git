import { IconSearch } from "@tabler/icons-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FilterInput } from "#web/components/ui/input.tsx";
import { branchOptionClass } from "#web/features/branch-picker/branch-choices.tsx";
import { commandPrefix } from "#web/features/commands/commands.ts";
import {
  isShortcut,
  shortcutAria,
  shortcutLabel,
} from "#web/features/shortcuts/shortcuts.tsx";
import { isPressed } from "#web/lib/keys.ts";
import { revealHiddenOption } from "#web/lib/reveal-option.ts";

export interface PickerOption {
  readonly id: string;
  readonly content: ReactNode;
  readonly apart?: boolean;
  readonly current?: boolean;
  readonly disabled: boolean;
  readonly pending?: boolean;
  readonly problem?: string | undefined;
  readonly inspect?: () => void;
  readonly run: () => void;
  readonly inWorktree?: (() => void) | undefined;
}

export interface PickerOptions {
  readonly field: string;
  readonly lead?: ReactNode;
  readonly placeholder?: string;
  readonly label: string;
  readonly options: readonly PickerOption[];
  readonly start: number;
  readonly notes: readonly string[];
}

const pageRows = 10;
const shownRows = 20;

function fitWholeRows(list: HTMLElement | null) {
  if (list === null) return;
  const limit = Math.min(window.innerHeight * 0.7, 576);
  const start = list.getBoundingClientRect().top - list.scrollTop;
  let height = limit;
  let whole = limit;
  for (const option of list.children) {
    height = option.getBoundingClientRect().bottom - start;
    if (height > limit) break;
    whole = height;
  }
  list.style.maxHeight = `${height > limit ? whole : limit}px`;
}

export function PickerList({
  field,
  label,
  lead,
  notes,
  onQuery,
  options,
  placeholder = "Find or create a branch · > for commands",
  query,
  start,
  width,
}: PickerOptions & {
  readonly onQuery: (query: string) => void;
  readonly query: string;
  readonly width: string;
}) {
  const id = useId();
  const gap = query.startsWith(commandPrefix) ? "mt-3" : "mt-2";
  const [chosen, setChosen] = useState<{
    readonly field: string;
    readonly id: string | undefined;
  }>();
  const kept = chosen?.field === field ? chosen.id : undefined;
  const highlighted =
    kept === undefined
      ? Math.min(start, options.length - 1)
      : options.findIndex((option) => option.id === kept);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitWholeRows(list.current));
  const choose = (index: number) =>
    setChosen({ field, id: options[index]?.id });
  if (kept === undefined && options[highlighted] !== undefined)
    choose(highlighted);
  const highlightedId = options[highlighted]?.id;
  const inspect = useEffectEvent((index: number) =>
    options[index]?.inspect?.(),
  );
  useEffect(() => {
    if (highlightedId !== undefined) inspect(highlighted);
  }, [highlighted, highlightedId]);
  const shownIds = options
    .slice(0, shownRows)
    .map((option) => option.id)
    .join("\n");
  useEffect(() => {
    for (const index of shownIds.split("\n").keys()) inspect(index);
  }, [shownIds]);
  const seen = useRef(new Set<string>());
  const inspectShown = () => {
    const { scrollTop = 0, clientHeight = 0 } = list.current ?? {};
    for (const [index, option] of options.entries()) {
      const row = list.current?.children[index];
      if (!(row instanceof HTMLElement) || seen.current.has(option.id))
        continue;
      const top = row.offsetTop - (list.current?.offsetTop ?? 0) - scrollTop;
      if (top > clientHeight || top + row.offsetHeight < 0) continue;
      seen.current.add(option.id);
      option.inspect?.();
    }
  };
  const optionId = (index: number) => `${id}-${index}`;
  const show = (index: number) =>
    document
      .getElementById(optionId(index))
      ?.scrollIntoView({ block: "nearest" });
  const showStart = useEffectEvent(() => show(highlighted));
  useEffect(() => {
    if (field !== "" || query !== "") showStart();
  }, [field, query]);
  const shown = useRef({ id: highlightedId, index: highlighted });
  useEffect(() => {
    const { id, index } = shown.current;
    if (id === highlightedId && index !== highlighted && highlighted >= 0)
      showStart();
    shown.current = { id: highlightedId, index: highlighted };
  }, [highlighted, highlightedId]);
  const last = options.length - 1;
  const enabledFrom = (from: number, step: number) => {
    const count = options.length;
    for (let moved = 0; moved < count; moved += 1) {
      const index = (from + step * moved + count * 2) % count;
      const option = options[index];
      if (option?.disabled === false || option?.pending) return index;
    }
    return highlighted;
  };
  const goTo = (index: number) => {
    choose(index);
    show(index);
  };
  const step = (offset: 1 | -1) =>
    goTo(
      enabledFrom(
        highlighted < 0 && offset < 0 ? last : highlighted + offset,
        offset,
      ),
    );
  const page = (offset: 1 | -1) => {
    const landing = highlighted + offset * pageRows;
    const inside = Math.max(0, Math.min(last, landing));
    const found = enabledFrom(inside, offset);
    const wrapped = (found - inside) * offset < 0;
    goTo(wrapped ? enabledFrom(inside, -offset) : found);
  };
  const activate = (index: number, inWorktree = false) => {
    const option = options[index];
    if (option === undefined || option.disabled) return;
    if (inWorktree) option.inWorktree?.();
    else option.run();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") step(1);
    else if (event.key === "ArrowUp") step(-1);
    else if (event.key === "PageDown") page(1);
    else if (event.key === "PageUp") page(-1);
    else if (event.key === "Enter") {
      const inWorktree = isShortcut("newWorktree", event);
      if (!event.repeat && (inWorktree || isPressed("Enter", event))) {
        if (highlighted < 0) step(1);
        else if (
          !revealHiddenOption(document.getElementById(optionId(highlighted)))
        )
          activate(highlighted, inWorktree);
      }
    } else return;
    event.preventDefault();
  };
  const problem = options.find((option) => option.problem !== undefined);
  return (
    <div className="flex max-w-full flex-col gap-1 text-body" style={{ width }}>
      <div className="-mx-1 -mt-1 flex items-center gap-2 border-border border-b py-1 pr-1 pl-3">
        {lead === undefined ? (
          <IconSearch
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        ) : (
          <span
            aria-hidden="true"
            className="max-w-1/2 shrink-0 truncate text-muted-foreground"
          >
            {lead}
          </span>
        )}
        <FilterInput
          aria-activedescendant={
            highlighted < 0 ? undefined : optionId(highlighted)
          }
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          aria-expanded="true"
          aria-label={field}
          autoComplete="off"
          autoFocus
          className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 focus-visible:ring-0 sm:h-7"
          onChange={(event) => {
            onQuery(event.target.value);
            setChosen(undefined);
          }}
          onClear={undefined}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          role="combobox"
          spellCheck={false}
          value={query}
        />
      </div>
      <div
        aria-label={label}
        className="flex flex-col overflow-y-auto"
        id={`${id}-list`}
        onScroll={inspectShown}
        ref={list}
        role="listbox"
      >
        {options.map((option, index) => (
          <button
            aria-current={option.current || undefined}
            aria-describedby={
              option.problem === undefined ? undefined : `${id}-problem`
            }
            aria-keyshortcuts={option.inWorktree && shortcutAria("newWorktree")}
            aria-selected={index === highlighted}
            className={`${branchOptionClass(index === highlighted)} ${option.apart ? gap : ""}`}
            aria-disabled={option.pending && option.disabled ? true : undefined}
            disabled={option.disabled && !option.pending}
            id={optionId(index)}
            key={option.id}
            onClick={({ target }) =>
              activate(
                index,
                target instanceof Element &&
                  target.closest("[data-in-worktree]") !== null,
              )
            }
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={() => choose(index)}
            role="option"
            tabIndex={-1}
            type="button"
          >
            {option.content}
            {option.inWorktree !== undefined && index === highlighted ? (
              <span
                aria-hidden="true"
                className="flex shrink-0 gap-1.5 rounded-control bg-foreground/10 px-1.5 text-meta leading-5 hover:bg-foreground/20"
                data-in-worktree
              >
                Create worktree
                <span className="text-muted-foreground">
                  {shortcutLabel("newWorktree")}
                </span>
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {problem === undefined ? null : (
        <p
          className="px-2 pb-1 text-meta wrap-anywhere text-destructive"
          id={`${id}-problem`}
          role="status"
        >
          {problem.problem}
        </p>
      )}
      {notes.map((note) => (
        <p
          className="px-2 pb-1 text-meta text-muted-foreground"
          key={note}
          role="status"
        >
          {note}
        </p>
      ))}
    </div>
  );
}
