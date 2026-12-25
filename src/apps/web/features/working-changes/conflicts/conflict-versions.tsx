import { IconFileDiff } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import { useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import {
  type ConflictFile,
  type ConflictRename,
  type ConflictSides,
  type RenameChoice,
  RepositoryConflictsApi,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import { FilesPaneToggle } from "#web/features/file-diff/diff-pane.tsx";
import { quotedSubject } from "#web/features/operation-recovery/operation-messages.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

const sideOrder = ["current", "incoming", "base"] as const;

const choiceOrder = ["current", "incoming", "both"] as const;

export type MergedSide = "current" | "incoming";

export function sideName(sides: ConflictSides | undefined, side: MergedSide) {
  const label = sides?.[side];
  switch (label?._tag) {
    case "Branch":
      return label.replayed === 0
        ? label.name
        : `${label.name} + ${label.replayed} ${label.replayed === 1 ? "commit" : "commits"}`;
    case "Commit":
      return quotedSubject(label.subject);
    case "Revert":
      return `revert of ${quotedSubject(label.subject)}`;
    case "Stash":
      return "stashed edits";
    default:
      return side === "current" ? "current changes" : "incoming changes";
  }
}

export function ConflictVersions({
  file,
  scope,
  sides,
}: {
  readonly file: ConflictFile;
  readonly scope: WorktreeScope;
  readonly sides: ConflictSides | undefined;
}) {
  const images = useEnvironmentQuery(
    RepositoryConflictsApi.images,
    file.stages.some(({ binary }) => binary)
      ? {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          path: file.path,
        }
      : skipToken,
    { changes: "index" },
  ).data;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
      <dl className="m-auto grid w-full max-w-4xl grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-4 text-meta">
        {sideOrder.map((side) => {
          const stage = file.stages.find(
            (candidate) => candidate.side === side,
          );
          const content = images?.sides.find(
            (image) => image.side === side,
          )?.content;
          return (
            <div key={side} className="flex min-w-0 flex-col gap-1.5">
              <dt className="truncate font-medium">
                {versionLabel(side, sides)}
              </dt>
              <dd className="flex flex-col gap-2 text-muted-foreground">
                {stage === undefined
                  ? "No file"
                  : `${stage.binary && !images ? "Binary · " : ""}${stage.bytes.toLocaleString()} bytes`}
                {stage === undefined ? null : content && images ? (
                  <img
                    alt={`${file.path} in ${versionLabel(side, sides)}`}
                    src={`data:${images.mime};base64,${content}`}
                    className="max-h-80 max-w-full self-start object-contain"
                  />
                ) : (
                  <IconFileDiff aria-hidden="true" className="size-8" />
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

export function RenameChoices({
  rename,
  sides,
  disabled,
  onChoose,
}: {
  readonly rename: ConflictRename;
  readonly sides: ConflictSides | undefined;
  readonly disabled: boolean;
  readonly onChoose: (choice: RenameChoice) => void;
}) {
  const [pending, setPending] = useState<MergedSide | null>(null);
  const choiceLabel = (choice: RenameChoice) =>
    choice === "both"
      ? "Keep both"
      : `Keep name from ${sideName(sides, choice)}`;
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col overflow-auto bg-background"
      aria-label="Conflict"
    >
      <div className="flex justify-end px-2 pt-1 @min-[40rem]/changes:hidden">
        <FilesPaneToggle />
      </div>
      <div className="m-auto flex max-w-2xl min-w-0 flex-col gap-4 p-4">
        <dl className="flex min-w-0 flex-col gap-3 text-control">
          <div>
            <dt className="text-muted-foreground">Renamed from</dt>
            <dd className="wrap-anywhere">{rename.from}</dd>
          </div>
          {(["current", "incoming"] as const).map((side) => (
            <div key={side}>
              <dt className="text-muted-foreground wrap-anywhere">
                {versionLabel(side, sides)}
              </dt>
              <dd className="font-medium wrap-anywhere">{rename[side]}</dd>
            </div>
          ))}
        </dl>
        {pending === null ? (
          <div className="flex flex-wrap gap-2">
            {choiceOrder.map((choice) => (
              <Button
                key={choice}
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() =>
                  choice === "both" ? onChoose(choice) : setPending(choice)
                }
              >
                {choiceLabel(choice)}
              </Button>
            ))}
          </div>
        ) : (
          <Confirmation
            title={`Delete ${rename[pending === "current" ? "incoming" : "current"]}?`}
            action={choiceLabel(pending)}
            disabled={disabled}
            onCancel={() => setPending(null)}
            onConfirm={() => {
              setPending(null);
              onChoose(pending);
            }}
          />
        )}
      </div>
    </section>
  );
}

function versionLabel(
  side: MergedSide | "base",
  sides: ConflictSides | undefined,
) {
  if (side !== "base") return sideName(sides, side);
  return sides?.base ? `Base · ${sides.base.slice(0, 8)}` : "Base";
}
