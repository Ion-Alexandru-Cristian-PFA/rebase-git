import type { ReactNode } from "react";
import type { UnmergedBranch } from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  ConfirmNotice,
  LossList,
} from "#web/features/notifications/persistent-notification.tsx";
import { deletionSummary } from "#web/features/refs/ref-deletion.ts";
import type { RefEditing } from "#web/features/refs/ref-editing.ts";

export function RefEditingStatus({
  editing,
  onOpenCommit,
}: {
  readonly editing: RefEditing;
  readonly onOpenCommit: (oid: string) => void;
}) {
  const { pending } = editing.deletion;
  if (pending === undefined) return null;
  const { title, target, rows } = deletionSummary(
    pending.deletion,
    pending.unmerged,
  );
  const [first] = rows;
  const losing = rows.filter(({ unmerged }) => unmerged !== undefined).length;
  return (
    <ConfirmNotice
      action="Delete"
      busy={pending.busy ? "Deleting" : undefined}
      disabled={pending.checking}
      key={pending.unmerged?.map(({ count }) => count).join() ?? "ask"}
      onCancel={editing.deletion.cancel}
      onConfirm={editing.deletion.confirm}
      summary={
        first?.unmerged !== undefined && rows.length === 1
          ? lostCommits(first.unmerged)
          : losing === 0
            ? undefined
            : `${losing} of ${rows.length.toLocaleString()} lose commits`
      }
      title={title}
      target={target}
    >
      {rows.length === 1 ? (
        first?.unmerged === undefined ? null : (
          <LostCommits unmerged={first.unmerged} onOpen={onOpenCommit} />
        )
      ) : (
        <LossList
          label="Branches and tags"
          className="mt-0 max-h-[40dvh] space-y-1.5 text-foreground wrap-anywhere"
        >
          {rows.map(({ name, local, remote, unmerged }) => (
            <li key={`${remote}/${name}`}>
              <div className="flex items-start justify-between gap-2">
                <span>{name}</span>
                <span className="flex max-w-3/5 flex-none flex-wrap justify-end gap-1">
                  {local ? <Place>Local</Place> : null}
                  {remote === undefined ? null : <Place>On {remote}</Place>}
                </span>
              </div>
              {unmerged === undefined ? null : (
                <>
                  <p className="font-medium">{lostCommits(unmerged)}</p>
                  <LostCommits unmerged={unmerged} onOpen={onOpenCommit} />
                </>
              )}
            </li>
          ))}
        </LossList>
      )}
    </ConfirmNotice>
  );
}

function lostCommits({ count }: UnmergedBranch) {
  return count === 1
    ? "Loses 1 commit"
    : `Loses ${count.toLocaleString()} commits`;
}

function LostCommits({
  unmerged: { commits, count },
  onOpen,
}: {
  readonly unmerged: UnmergedBranch;
  readonly onOpen: (oid: string) => void;
}) {
  const more = count - commits.length;
  return (
    <ul className="-mx-1.5 mt-1.5 max-h-40 overflow-y-auto text-muted-foreground">
      {commits.map(({ oid, subject }) => (
        <li key={oid}>
          <button
            className="group/commit flex w-full min-w-0 items-baseline gap-2 rounded-control px-1.5 py-0.5 text-left text-foreground outline-none hover:bg-accent focus-ring"
            onClick={() => onOpen(oid)}
            type="button"
          >
            <span className="min-w-0 flex-1 truncate">{subject}</span>
            <span className="shrink-0 font-mono text-meta text-muted-foreground underline decoration-muted-foreground/60 underline-offset-2 group-hover/commit:text-foreground group-focus-visible/commit:text-foreground">
              {oid.slice(0, 8)}
            </span>
          </button>
        </li>
      ))}
      {more > 0 ? (
        <li className="px-1.5 py-0.5">and {more.toLocaleString()} more</li>
      ) : null}
    </ul>
  );
}

function Place({ children }: { readonly children: ReactNode }) {
  return (
    <span className="rounded-control bg-foreground/8 px-1.5 text-meta leading-5">
      {children}
    </span>
  );
}
