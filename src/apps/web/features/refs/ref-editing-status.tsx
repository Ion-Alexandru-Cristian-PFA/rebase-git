import type { ReactNode } from "react";
import type { UnmergedBranch } from "#contracts/repository-refs/repository-branches.contract.ts";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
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
  const { title, rows } = deletionSummary(pending.deletion, pending.unmerged);
  const [first] = rows;
  return (
    <ConfirmNotice
      notice={pending.deletion.kind === "tag" ? "deleteTag" : "deleteBranch"}
      action="Delete"
      busy={pending.busy ? "Deleting" : undefined}
      key={pending.earlier === undefined ? "ask" : "unmerged"}
      onCancel={editing.deletion.cancel}
      onConfirm={editing.deletion.confirm}
      title={title}
    >
      {pending.deletion.kind === "tag" &&
      pending.deletion.otherRemotes !== undefined ? (
        <TagReturns
          remotes={pending.deletion.otherRemotes}
          several={rows.length > 1}
        />
      ) : null}
      {rows.length === 1 ? (
        first?.unmerged === undefined ? null : (
          <LostCommits unmerged={first.unmerged} onOpen={onOpenCommit} />
        )
      ) : (
        <ul className="max-h-[40dvh] space-y-1.5 overflow-y-auto text-foreground wrap-anywhere">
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
                <LostCommits unmerged={unmerged} onOpen={onOpenCommit} />
              )}
            </li>
          ))}
        </ul>
      )}
    </ConfirmNotice>
  );
}

function TagReturns({
  remotes,
  several,
}: {
  readonly remotes: readonly string[];
  readonly several: boolean;
}) {
  const [only = ""] = remotes;
  const tag = several ? "them" : "it";
  return (
    <p>
      If {remotes.length === 1 ? only : "a remote"} has {tag} too, the next
      fetch brings {tag} back.
    </p>
  );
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
    <div className="text-muted-foreground">
      <p>
        {count === 1
          ? "1 commit exists nowhere else."
          : `${count.toLocaleString()} commits exist nowhere else.`}
      </p>
      <ul className="-mx-1.5 mt-0.5 max-h-40 overflow-y-auto">
        {commits.map(({ oid, subject }) => (
          <li key={oid}>
            <button
              className="flex w-full min-w-0 items-baseline gap-2 rounded-control px-1.5 py-0.5 text-left text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/30"
              onClick={() => onOpen(oid)}
              type="button"
            >
              <span className="min-w-0 flex-1 truncate">{subject}</span>
              <span className="shrink-0 font-mono text-badge text-muted-foreground">
                {oid.slice(0, 7)}
              </span>
            </button>
          </li>
        ))}
        {more > 0 ? (
          <li className="px-1.5 py-0.5">and {more.toLocaleString()} more</li>
        ) : null}
      </ul>
    </div>
  );
}

function Place({ children }: { readonly children: ReactNode }) {
  return (
    <span className="rounded-control bg-foreground/8 px-1.5 text-meta leading-5">
      {children}
    </span>
  );
}
