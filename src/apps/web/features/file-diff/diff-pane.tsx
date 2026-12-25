import {
  IconArrowsDiagonal,
  IconArrowsDiagonalMinimize2,
  IconLayoutSidebarFilled,
} from "@tabler/icons-react";
import { createContext, useContext } from "react";
import { Button } from "#web/components/ui/button.tsx";

export const DiffPane = createContext<
  | {
      readonly listed: boolean;
      readonly filtered: string | undefined;
      readonly toggleList: (() => void) | undefined;
      readonly expanded: boolean;
      readonly expand: ((expanded: boolean) => void) | undefined;
    }
  | undefined
>(undefined);

export function FilesPaneToggle() {
  const pane = useContext(DiffPane);
  const filtered = pane?.listed ? undefined : pane?.filtered;
  return pane?.toggleList === undefined ? null : (
    <Button
      aria-label={
        filtered === undefined
          ? "Files pane"
          : `Files pane, ${filtered.replace("/", " of ")}`
      }
      aria-pressed={pane.listed}
      className="text-muted-foreground aria-pressed:bg-sidebar-accent aria-pressed:text-foreground @min-[40rem]/changes:hidden"
      data-files-pane-toggle
      onClick={pane.toggleList}
      size={pane.listed ? "icon-xs" : "xs"}
      variant="ghost"
    >
      <IconLayoutSidebarFilled aria-hidden="true" />
      {pane.listed ? null : (
        <span className="tabular-nums">
          <span className="hidden @min-[30rem]:inline">Files </span>
          {filtered}
        </span>
      )}
    </Button>
  );
}

export function ExpandToggle() {
  const pane = useContext(DiffPane);
  if (pane?.expand === undefined) return null;
  const { expand, expanded } = pane;
  return (
    <Button
      aria-label={expanded ? "Show commit graph" : "Expand changes"}
      aria-pressed={expanded}
      onClick={() => expand(!expanded)}
      size="icon-xs"
      variant="ghost"
    >
      {expanded ? (
        <IconArrowsDiagonalMinimize2 aria-hidden="true" />
      ) : (
        <IconArrowsDiagonal aria-hidden="true" />
      )}
    </Button>
  );
}
