import { IconHierarchy2 } from "@tabler/icons-react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { IconToggles } from "#web/components/ui/icon-switch.tsx";
import { SearchInput } from "#web/components/ui/input.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";
import { FilesPaneToggle } from "#web/features/file-diff/diff-pane.tsx";
import { cn } from "#web/lib/utils.ts";

export function FileListToolbar({
  count,
  empty = false,
  filter,
  onFilter,
  tree,
  onTree,
  region,
  action,
  children,
}: {
  readonly count?: number;
  readonly empty?: boolean;
  readonly filter: string;
  readonly onFilter: (filter: string) => void;
  readonly tree: boolean;
  readonly onTree: (tree: boolean) => void;
  readonly region: RefObject<HTMLElement | null>;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-10 shrink-0 items-center gap-1 px-2",
        empty && filter === "" && "hidden",
      )}
    >
      {count !== undefined && count <= scannableFiles && filter === "" ? (
        <span className="flex-1" />
      ) : (
        <SearchInput
          aria-label="Filter changed files"
          className="flex-1"
          onChange={(event) => onFilter(event.target.value)}
          onClear={() => onFilter("")}
          placeholder="Filter files"
          value={filter}
        />
      )}
      <ScrollTopButton region={region} />
      {action}
      {count === 1 ? null : (
        <IconToggles
          toggles={[
            {
              label: "Tree view",
              Icon: IconHierarchy2,
              pressed: tree,
              onChange: onTree,
            },
          ]}
        />
      )}
      {children ?? <FilesPaneToggle />}
    </div>
  );
}

const scannableFiles = 7;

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
