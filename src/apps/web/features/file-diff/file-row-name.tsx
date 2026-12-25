import type { ReactNode } from "react";
import type {
  ChangedFile,
  ChangedLines,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { MiddleCutName } from "#web/components/ui/middle-cut-name.tsx";
import type { ChangeTreeRow } from "#web/features/file-diff/file-tree.ts";
import { compactCount } from "#web/lib/compact-count.ts";
import { cn } from "#web/lib/utils.ts";

type FileStatus = Exclude<ChangedFile["status"], "U">;

export interface NamedFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: ChangedFile["status"];
}

const statusTones: Partial<Record<FileStatus, string>> = {
  A: "text-success",
  "?": "text-success",
  D: "text-destructive line-through decoration-1 decoration-destructive/30",
  R: "text-info",
};

const folderTone =
  "text-meta text-placeholder in-aria-pressed:text-muted-foreground group-hover:text-muted-foreground group-has-[:focus-visible]:text-muted-foreground";

const statusLabels: Record<FileStatus, string> = {
  A: "Added",
  M: "Modified",
  D: "Deleted",
  R: "Renamed",
  T: "Type changed",
  "?": "Untracked",
};

export function FileRowName<File extends NamedFile>({
  row,
  tree,
  statusId,
  counts,
}: {
  readonly row: ChangeTreeRow<File>;
  readonly tree: boolean;
  readonly statusId: string;
  readonly counts?: ReactNode;
}) {
  if (row.file === undefined)
    return <span className="min-w-0 truncate text-body">{row.name}/</span>;
  const { previousPath, status } = row.file;
  const tone =
    (status === "U" ? undefined : statusTones[status]) ??
    "text-sidebar-accent-foreground";
  return (
    <>
      {tree ? (
        <>
          <MiddleCutName name={row.name} className={tone} />
          {previousPath ? (
            <span className="min-w-0 shrink-[100] truncate text-meta text-muted-foreground">
              ← {renameHint(previousPath, row.key)}
            </span>
          ) : null}
        </>
      ) : (
        <FlatFileName
          path={row.key}
          className={tone}
          counts={counts}
          note={
            previousPath
              ? `← ${[renameHint(previousPath, row.key), folderOf(row.key)]
                  .filter(Boolean)
                  .join(" · ")}`
              : undefined
          }
        />
      )}
      {status === "U" ? null : (
        <span id={statusId} className="sr-only">
          {statusLabels[status]}
        </span>
      )}
    </>
  );
}

export function FlatFileName({
  path,
  className,
  counts,
  note,
}: {
  readonly path: string;
  readonly className: string;
  readonly counts?: ReactNode;
  readonly note?: string | undefined;
}) {
  const folder = folderOf(path);
  const below = note !== undefined || folder !== "";
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex min-w-0 items-center justify-between gap-1.5 leading-4">
        <MiddleCutName
          name={fileName(path)}
          className={cn("in-data-current:font-medium", className)}
        />
        {below ? null : counts}
      </span>
      {below ? (
        <span className="flex min-w-0 items-center gap-1.5">
          {note !== undefined ? (
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                folderTone,
                "leading-3.5",
              )}
            >
              {note}
            </span>
          ) : (
            <FolderEnd
              path={folder}
              className={cn(folderTone, "h-3.5 flex-1 leading-3.5")}
            />
          )}
          {counts}
        </span>
      ) : null}
    </span>
  );
}

function markCut(line: HTMLElement | null) {
  if (line === null) return;
  const observer = new ResizeObserver(() => {
    line.removeAttribute("data-bare");
    const cut = line.offsetHeight > (line.parentElement?.offsetHeight ?? 0);
    line.toggleAttribute("data-cut", cut);
    const folder = line.querySelector<HTMLElement>("[data-folder]");
    line.toggleAttribute(
      "data-bare",
      cut && folder !== null && folder.offsetTop > 0,
    );
  });
  observer.observe(line);
  return () => observer.disconnect();
}

function FolderEnd({
  path,
  className,
  children,
}: {
  readonly path: string;
  readonly className: string;
  readonly children?: ReactNode;
}) {
  const nearest = path
    .split("/")
    .filter(Boolean)
    .map((name, index, names) => ({
      name:
        children === undefined && index === names.length - 1
          ? name
          : `${name}/`,
      path: names.slice(0, index + 1).join("/"),
    }))
    .toReversed();
  return (
    <span className={cn("min-w-0 overflow-y-clip", className)}>
      <span
        className="relative flex flex-row-reverse flex-wrap justify-end data-cut:not-data-bare:pl-[1.2em] data-cut:not-data-bare:before:absolute data-cut:not-data-bare:before:left-0 data-cut:not-data-bare:before:content-['…/']"
        ref={markCut}
      >
        {children}
        {nearest.map((folder) => (
          <span key={folder.path} className="max-w-full truncate" data-folder>
            {folder.name}
          </span>
        ))}
      </span>
    </span>
  );
}

export function LineCounts({
  lines,
  className,
  exact = false,
}: {
  readonly lines: ChangedLines;
  readonly className?: string;
  readonly exact?: boolean;
}) {
  const shown = (count: number) =>
    exact ? count.toLocaleString() : compactCount(count);
  return (
    <span
      className={cn(
        "flex min-w-14 justify-end pr-1 font-mono tabular-nums",
        exact ? "gap-2 text-meta" : "gap-1 text-meta",
        className,
      )}
    >
      {lines && lines.added > 0 ? (
        <span className="text-success">+{shown(lines.added)}</span>
      ) : null}
      {lines && lines.removed > 0 ? (
        <span className="text-destructive">−{shown(lines.removed)}</span>
      ) : null}
    </span>
  );
}

export function FilePath({
  path,
  onOpen,
  children,
}: {
  readonly path: string;
  readonly onOpen?: ((name: Element) => void) | undefined;
  readonly children?: ReactNode;
}) {
  const name = (
    <MiddleCutName
      name={fileName(path)}
      className="font-medium text-foreground"
    />
  );
  return (
    <FolderEnd
      path={folderOf(path)}
      className="block h-7 text-body leading-7 text-muted-foreground"
    >
      <span className="flex h-7 max-w-full items-center gap-2">
        {onOpen === undefined ? (
          name
        ) : (
          <button
            type="button"
            aria-haspopup="menu"
            aria-label={`${fileName(path)} actions`}
            className="flex h-5 min-w-0 items-center rounded-control leading-5 underline-offset-2 outline-none hover:underline focus-ring"
            onClick={({ currentTarget }) => onOpen(currentTarget)}
          >
            {name}
          </button>
        )}
        {children}
      </span>
    </FolderEnd>
  );
}

export function fileName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function folderOf(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

export function renameHint(previousPath: string, path: string) {
  const { prefix, before, suffix } = renameParts(previousPath, path);
  if (suffix.length === 0) return before.join("/");
  const folder = before.length > 0 ? before : prefix.slice(-1);
  return `${folder.join("/")}/`;
}

function renameParts(previousPath: string, path: string) {
  const from = previousPath.split("/");
  const to = path.split("/");
  let start = 0;
  while (
    start < from.length - 1 &&
    start < to.length - 1 &&
    from[start] === to[start]
  )
    start++;
  let end = 0;
  while (
    end < from.length - start &&
    end < to.length - start &&
    from.at(-1 - end) === to.at(-1 - end)
  )
    end++;
  return {
    prefix: from.slice(0, start),
    before: from.slice(start, from.length - end),
    suffix: from.slice(from.length - end),
  };
}
