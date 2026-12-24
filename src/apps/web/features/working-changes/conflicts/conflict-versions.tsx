import { IconFileDiff } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import { useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import {
  type ConflictFile,
  type ConflictRename,
  type ConflictSide,
  type ConflictSides,
  type RenameChoice,
  RepositoryConflictsApi,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

const sideOrder = ["current", "incoming", "base"] as const;

const sideNames: Record<ConflictSide, string> = {
  base: "Base",
  current: "Current",
  incoming: "Incoming",
};

const choiceLabels: Record<RenameChoice, string> = {
  current: "Use current name",
  incoming: "Use incoming name",
  both: "Keep both",
};

const choiceOrder = ["current", "incoming", "both"] as const;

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
                    alt={`${sideNames[side]} version of ${file.path}`}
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
  const [pending, setPending] = useState<"current" | "incoming" | null>(null);
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col overflow-auto bg-background"
      aria-label="Conflict"
    >
      <div className="m-auto flex max-w-2xl min-w-0 flex-col gap-4 p-4">
        <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-control">
          <dt className="text-muted-foreground">Renamed from</dt>
          <dd className="wrap-anywhere">{rename.from}</dd>
          {(["current", "incoming"] as const).map((side) => (
            <div key={side} className="contents">
              <dt className="truncate text-muted-foreground">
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
                {choiceLabels[choice]}
              </Button>
            ))}
          </div>
        ) : (
          <Confirmation
            title={`Delete ${rename[pending === "current" ? "incoming" : "current"]} and its edits?`}
            action={choiceLabels[pending]}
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

function versionLabel(side: ConflictSide, sides: ConflictSides | undefined) {
  const identity = sides?.[side].ref ?? sides?.[side].commit?.slice(0, 8);
  return identity ? `${sideNames[side]} · ${identity}` : sideNames[side];
}
