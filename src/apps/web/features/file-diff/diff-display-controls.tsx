import {
  IconAdjustmentsHorizontal,
  IconArrowAutofitHeight,
  IconColumns,
  IconSpaceOff,
  IconTextWrap,
} from "@tabler/icons-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import type {
  ChangedFile,
  ChangedLines,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import {
  type IconToggle,
  IconToggles,
} from "#web/components/ui/icon-switch.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";
import {
  ExpandToggle,
  FilesPaneToggle,
} from "#web/features/file-diff/diff-pane.tsx";
import type { FilePlace } from "#web/features/file-diff/diff-stack.tsx";
import { diffFacts } from "#web/features/file-diff/file-preview.tsx";
import {
  FilePath,
  fileName,
  LineCounts,
  renameHint,
} from "#web/features/file-diff/file-row-name.tsx";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { shortcutLabel } from "#web/features/shortcuts/shortcuts.tsx";
import { cn } from "#web/lib/utils.ts";

interface ShownFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly lines: ChangedLines;
  readonly status: ChangedFile["status"];
}

export const TopControls = createContext<{
  readonly slot: HTMLElement | null;
  readonly setSlot: (slot: HTMLElement | null) => void;
}>({ slot: null, setSlot: () => undefined });

export function DiffDisplayControls({
  file,
  fileMenu,
  onFileMenuClose,
  filesToggle,
  diff = null,
  expanded,
  onExpand,
  preferences: prefs,
  onPreferences,
  children,
  find = null,
  onFind,
  region,
  stacked,
  actions,
}: {
  readonly file?: ShownFile | undefined;
  readonly fileMenu?: (() => readonly Action[]) | undefined;
  readonly onFileMenuClose?: (() => void) | undefined;
  readonly filesToggle?: ReactNode;
  readonly diff?: ChangeDiff | null;
  readonly expanded: boolean;
  readonly onExpand?: ((expanded: boolean) => void) | undefined;
  readonly preferences: DiffPreferences;
  readonly onPreferences: (preferences: DiffPreferences) => void;
  readonly children?: ReactNode;
  readonly find?: ReactNode;
  readonly onFind?: (() => void) | undefined;
  readonly region: RefObject<HTMLElement | null>;
  readonly stacked?: FilePlace | undefined;
  readonly actions?: ReactNode;
}) {
  const steps = stacked?.active !== false;
  const top = stacked?.top !== false;
  const wordWrap: IconToggle = {
    label: "Word wrap",
    text: "Wrap",
    Icon: IconTextWrap,
    pressed: prefs.wrap,
    onChange: (wrap) => onPreferences({ ...prefs, wrap }),
  };
  const filters: readonly IconToggle[] = [
    {
      label: "Ignore whitespace",
      text: "Ignore whitespace",
      Icon: IconSpaceOff,
      pressed: prefs.hideWhitespace,
      onChange: (hideWhitespace) => onPreferences({ ...prefs, hideWhitespace }),
    },
    ...(onExpand
      ? [
          {
            label:
              top || file === undefined
                ? "Show all lines"
                : `Show all lines in ${fileName(file.path)}`,
            text: "All lines",
            Icon: IconArrowAutofitHeight,
            pressed: expanded,
            onChange: onExpand,
          },
        ]
      : []),
  ];
  const { slot, setSlot } = useContext(TopControls);
  const textual =
    diff === null || diff.kind === "text" || diff.kind === "partial";
  const oneSided = file !== undefined && "AD?".includes(file.status);
  const active = filters.filter(({ pressed }) => pressed);
  const controls = (
    <>
      <div
        className={cn(
          "flex shrink-0 items-center",
          (!top || find === null) && "@min-[34rem]:mr-2",
        )}
      >
        {filesToggle ?? <FilesPaneToggle />}
      </div>
      {!textual || active.length === 0 ? null : (
        <IconToggles
          toggles={
            !top || find === null
              ? active
              : active.map(({ text: _, ...toggle }) => toggle)
          }
        />
      )}
      {textual ? (
        <>
          {oneSided ? null : (
            <div className="hidden @min-[29rem]:block">
              <IconToggles
                toggles={[
                  {
                    label: "Split view",
                    text: "Split",
                    roomy: true,
                    Icon: IconColumns,
                    pressed: prefs.split,
                    onChange: (split) => onPreferences({ ...prefs, split }),
                  },
                ]}
              />
            </div>
          )}
          <OptionsMenu
            findLabel={
              top || file === undefined
                ? "Find in file"
                : `Find in ${fileName(file.path)}`
            }
            toggles={[wordWrap, ...filters]}
            onFind={find === null ? onFind : undefined}
          />
        </>
      ) : null}
      <ExpandToggle />
    </>
  );
  return (
    <fieldset
      className={cn(
        "@container min-w-0 shrink-0 border-border border-b px-2",
        stacked !== undefined && "sticky top-0 z-10 bg-background",
        stacked?.active &&
          !stacked.top &&
          "bg-(--cursor) [--muted-foreground:var(--popover-selected-muted)]",
      )}
      aria-label="Diff display controls"
      data-diff-header
    >
      <div
        className={cn(
          "flex min-h-[39px] min-w-0 items-center gap-1",
          find != null && "@max-[34rem]:flex-wrap @max-[34rem]:py-1.5",
        )}
      >
        {file === undefined ? null : (
          <FileTitle
            className={
              find == null
                ? ""
                : "@max-[34rem]:max-w-max @max-[34rem]:grow-999 @max-[34rem]:basis-0"
            }
            file={file}
            facts={diff === null ? [] : diffFacts(diff)}
            menu={fileMenu}
            onMenuClose={onFileMenuClose}
          />
        )}
        {actions}
        <div className="flex-1" />
        {find}
        <div
          className={
            steps && find === null
              ? "ml-auto flex shrink-0 items-center gap-1"
              : "hidden"
          }
        >
          {stacked === undefined ? (
            <ScrollTopButton className="mr-2" region={region} />
          ) : null}
          {children}
        </div>
        {steps && top ? controls : null}
        {steps && !top && slot !== null ? createPortal(controls, slot) : null}
        {top && !steps ? (
          <div
            className="ml-1 flex shrink-0 items-center gap-1"
            data-top-controls
            ref={setSlot}
          />
        ) : null}
      </div>
    </fieldset>
  );
}

function FileTitle({
  className,
  file: { path, previousPath, lines },
  facts,
  menu,
  onMenuClose,
}: {
  readonly className: string;
  readonly file: ShownFile;
  readonly facts: readonly string[];
  readonly menu: (() => readonly Action[]) | undefined;
  readonly onMenuClose: (() => void) | undefined;
}) {
  return (
    <FileHeading
      className={cn("min-w-0 px-1", className)}
      path={path}
      menu={menu}
      onMenuClose={onMenuClose}
    >
      {[
        ...(previousPath === null
          ? []
          : [`← ${renameHint(previousPath, path)}`]),
        ...facts,
      ].map((fact) => (
        <span
          key={fact}
          className="min-w-0 shrink-[50] truncate text-meta text-muted-foreground"
        >
          {fact}
        </span>
      ))}
      <LineCounts lines={lines} className="min-w-0 shrink-0 pr-0 text-meta" />
    </FileHeading>
  );
}

export function FileHeading({
  className,
  path,
  menu,
  onMenuClose,
  children,
}: {
  readonly className: string;
  readonly path: string;
  readonly menu: (() => readonly Action[]) | undefined;
  readonly onMenuClose?: (() => void) | undefined;
  readonly children?: ReactNode;
}) {
  const title = (
    <div className={className}>
      <FilePath
        path={path}
        onOpen={menu === undefined ? undefined : openContextMenuAt}
      >
        {children}
      </FilePath>
    </div>
  );
  return menu === undefined ? (
    title
  ) : (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) onMenuClose?.();
      }}
    >
      <ContextMenuTrigger render={title} />
      <ContextMenuContent className="w-max min-w-48 max-w-md">
        <ActionMenuItems actions={menu} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function OptionsMenu({
  findLabel,
  toggles,
  onFind,
}: {
  readonly findLabel: string;
  readonly toggles: readonly IconToggle[];
  readonly onFind: (() => void) | undefined;
}) {
  const finds = useRef(false);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) finds.current = false;
      }}
      onOpenChangeComplete={(open) => {
        if (!open && finds.current) onFind?.();
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button size="icon-xs" variant="ghost" aria-label="View options" />
        }
      >
        <IconAdjustmentsHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-52"
        finalFocus={() => !finds.current}
      >
        {onFind === undefined ? null : (
          <>
            <DropdownMenuItem
              onClick={() => {
                finds.current = true;
              }}
            >
              <span className="min-w-0 truncate">{findLabel}</span>
              <span className="ml-auto text-meta text-muted-foreground">
                {shortcutLabel("find")}
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {toggles.map(({ label, pressed, onChange }) => (
          <DropdownMenuCheckboxItem
            key={label}
            checked={pressed}
            onCheckedChange={onChange}
          >
            {label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
