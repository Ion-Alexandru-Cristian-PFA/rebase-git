import { type ReactNode, useState } from "react";
import type { CommitFile } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { RouteInput } from "#contracts/environment-connection/environment-route.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import CommitDiff, {
  type SteppedHunk,
} from "#web/features/commit-inspection/commit-diff.tsx";
import {
  DiffStack,
  type FilePlace,
} from "#web/features/file-diff/diff-stack.tsx";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import {
  type DiffRead,
  type DiffRoute,
  useDiffRead,
} from "#web/features/file-diff/hooks/use-diff-read.ts";
import type { FileBeside } from "#web/features/file-diff/hunk-stepper.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";

export interface DiffSource<Route extends DiffRoute = DiffRoute> {
  readonly route: Route;
  readonly inputFor: (file: CommitFile) => RouteInput<Route>;
  readonly enabled: boolean;
}

interface PreferencesChoice {
  readonly preferences: DiffPreferences;
  readonly choosePreferences: (preferences: DiffPreferences) => void;
}

interface CommitDiffsProps extends PreferencesChoice {
  readonly files: readonly CommitFile[];
  readonly shown: readonly string[];
  readonly path: string | null;
  readonly open: (path: string) => void;
  readonly source: DiffSource;
  readonly menuFor?: (
    file: CommitFile,
  ) => (() => readonly Action[]) | undefined;
  readonly onFileMenuClose?: () => void;
  readonly preview?: DiffRead | undefined;
  readonly focus?: { readonly start: number; readonly end: number } | undefined;
  readonly searched?:
    | (PreferencesChoice & {
        readonly text: string;
        readonly paths: readonly string[];
      })
    | undefined;
  readonly treeToggle: ReactNode;
  readonly fileBeside: FileBeside;
}

export default function CommitDiffs(props: CommitDiffsProps) {
  const { files, shown, path, open } = props;
  const newUi = useNewUi();
  const [stepped, setStepped] = useState<SteppedHunk>();
  const active = files.find((file) => file.path === path);
  if (active === undefined) return null;
  if (newUi && shown.length === 0)
    return props.treeToggle === null ? null : (
      <section
        aria-label="Commit file diffs"
        className="flex h-full min-h-0 flex-1 flex-col bg-repository"
      >
        <div className="@container flex min-h-10 shrink-0 items-center justify-end border-border border-b px-2">
          {props.treeToggle}
        </div>
        <p className="m-auto text-body text-muted-foreground">
          No matching files
        </p>
      </section>
    );
  const step = { stepped, setStepped };
  if (!newUi || !shown.includes(active.path))
    return <ReadDiff {...props} {...step} file={active} />;
  const byPath = new Map(files.map((file) => [file.path, file]));
  const stack = shown.flatMap((path) => {
    const file = byPath.get(path);
    return file === undefined
      ? []
      : [{ key: path, path, lines: file.lines, file }];
  });
  return (
    <DiffStack
      label="Commit file diffs"
      files={stack}
      active={active.path}
      onActive={({ path }) => open(path)}
    >
      {({ file }, stacked) => (
        <ReadDiff {...props} {...step} file={file} stacked={stacked} />
      )}
    </DiffStack>
  );
}

function ReadDiff({
  file,
  stacked,
  source: { route, inputFor, enabled },
  menuFor,
  onFileMenuClose,
  preview,
  focus,
  searched,
  preferences: usual,
  choosePreferences: chooseUsual,
  treeToggle,
  fileBeside,
  stepped,
  setStepped,
}: CommitDiffsProps & {
  readonly file: CommitFile;
  readonly stacked?: FilePlace;
  readonly stepped: SteppedHunk | undefined;
  readonly setStepped: (stepped: SteppedHunk) => void;
}) {
  const focal = stacked?.active !== false;
  const match = searched?.paths.includes(file.path) ? searched : undefined;
  const { preferences, choosePreferences } = match ?? {
    preferences: usual,
    choosePreferences: chooseUsual,
  };
  const read = useDiffRead(
    route,
    inputFor(file),
    { enabled, changes: "none" },
    preferences.hideWhitespace,
  );
  return (
    <CommitDiff
      file={file}
      fileMenu={menuFor?.(file)}
      {...(onFileMenuClose && { onFileMenuClose })}
      diff={(focal && preview) || read}
      preview={focal && preview !== undefined}
      focus={focal ? focus : undefined}
      searched={focal && preview !== undefined ? undefined : match?.text}
      preferences={preferences}
      choosePreferences={choosePreferences}
      treeToggle={treeToggle}
      fileBeside={fileBeside}
      stepped={stepped}
      onStepped={setStepped}
      stacked={stacked}
    />
  );
}
