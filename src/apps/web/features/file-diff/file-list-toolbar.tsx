import { IconList, IconListTree, IconSearch, IconX } from "@tabler/icons-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useRef,
} from "react";
import { Button } from "#web/components/ui/button.tsx";
import { IconSwitch } from "#web/components/ui/icon-switch.tsx";
import { FilterInput } from "#web/components/ui/input.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";

const viewOptions = [
  { value: "list", label: "List view", Icon: IconList },
  { value: "tree", label: "Tree view", Icon: IconListTree },
] as const;

export function FileListToolbar({
  filter,
  onFilter,
  tree,
  onTree,
  region,
  children,
}: {
  readonly filter: string;
  readonly onFilter: (filter: string) => void;
  readonly tree: boolean;
  readonly onTree: (tree: boolean) => void;
  readonly region: RefObject<HTMLElement | null>;
  readonly children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex shrink-0 items-center gap-2 p-2">
      <div className="relative min-w-0 flex-1">
        <IconSearch
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <FilterInput
          aria-label="Filter changed files"
          placeholder="Filter files"
          className={filter === "" ? "pl-9" : "pr-8 pl-9"}
          ref={input}
          value={filter}
          onChange={(event) => onFilter(event.target.value)}
          onClear={() => onFilter("")}
        />
        {filter === "" ? null : (
          <Button
            aria-label="Clear filter"
            className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground active:not-aria-[haspopup]:-translate-y-1/2"
            onClick={() => {
              onFilter("");
              input.current?.focus();
            }}
            size="icon-xs"
            variant="ghost"
          >
            <IconX aria-hidden="true" />
          </Button>
        )}
      </div>
      <ScrollTopButton region={region} />
      <IconSwitch
        label="File view"
        options={viewOptions}
        value={tree ? "tree" : "list"}
        onChange={(value) => onTree(value === "tree")}
      />
      {children}
    </div>
  );
}

export function clearFilterOnEscape(
  filter: string,
  onFilter: (filter: string) => void,
) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      filter === "" ||
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    onFilter("");
  };
}
