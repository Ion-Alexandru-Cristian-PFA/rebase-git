import { useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  activeHead,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { usePush } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  type PushTarget,
  pushDestination,
  resolvePushTarget,
} from "#web/features/remote-sync/push-target.ts";
import { usePull } from "#web/features/remote-sync/use-pull.ts";
import {
  AmendCheckbox,
  type CommitEditorView,
  CommitSubject,
  useCommitForm,
} from "#web/features/working-changes/components/commit-editor.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import {
  RepositoryScopeProvider,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

export function CommitRow({
  view,
  writable,
}: {
  readonly view: CommitEditorView & Pick<WorkingChangesView, "scope">;
  readonly writable: boolean;
}) {
  const form = useCommitForm(view, writable);
  const { draft, editDraft } = form;
  const [describing, setDescribing] = useState(false);
  const branch = useActiveHead()?.branch;
  const disabled = view.loading || view.busy;
  const [scope] = useState(useRepositoryScope());
  const { repositoryId, worktreePath } = view.scope;
  return (
    <section
      aria-label="Commit editor"
      className="@container/commit flex shrink-0 flex-col gap-2 border-border border-t bg-background p-2.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1 @max-[34rem]/commit:basis-full">
          <CommitSubject
            form={form}
            disabled={disabled}
            onFocus={() => setDescribing(true)}
            placeholder={
              branch === undefined ? "Commit message" : `Commit to ${branch}`
            }
          />
        </div>
        <AmendCheckbox form={form} view={view} label="Amend" />
        <div className="ml-auto flex items-center gap-2">
          <RepositoryScopeProvider
            scope={scope && { ...scope, repositoryId, worktreePath }}
          >
            <CommitAndPush
              commit={view.commit}
              disabled={!form.canCommit || view.amend}
            />
          </RepositoryScopeProvider>
          <Button
            aria-keyshortcuts="Control+Enter Meta+Enter"
            className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
            disabled={!form.canCommit}
            onClick={view.commit}
          >
            {form.count === 0 && !view.amend && !view.busy
              ? "Commit"
              : form.label}
          </Button>
        </div>
      </div>
      {describing || draft.description !== "" ? (
        <textarea
          aria-label="Commit description"
          placeholder="Description"
          className="field-sizing-content max-h-48 min-h-14 w-full resize-none rounded-control border border-input bg-field px-[calc(--spacing(3)-1px)] py-1.5 text-control text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          value={draft.description}
          disabled={disabled}
          maxLength={28000}
          onKeyDown={form.onFieldKeyDown}
          onChange={(event) =>
            editDraft({ ...draft, description: event.target.value })
          }
        />
      ) : null}
    </section>
  );
}

function CommitAndPush({
  commit,
  disabled,
}: {
  readonly commit: WorkingChangesView["commit"];
  readonly disabled: boolean;
}) {
  const worktreePath = useRepositoryScope()?.worktreePath ?? "";
  const { refs, read } = useScopedRepositoryRefs();
  const errorToast = useErrorToast();
  const pull = usePull();
  const push = usePush((name) => void pull.pull(name));
  const branch = useActiveHead()?.branch;
  const target = resolvePushTarget(refs, branch);
  if (target === undefined) return null;
  const run = async () => {
    const committed = await commit();
    if (committed === undefined || committed === null) return;
    const fresh = await read();
    const head = fresh && activeHead(fresh, worktreePath);
    const next = resolvePushTarget(fresh, branch);
    if (
      head?.branch === branch &&
      head?.commit === committed &&
      next !== undefined &&
      destination(next) === destination(target)
    )
      push.push(next, fresh);
    else
      errorToast.show(
        "push",
        "Couldn't confirm where to push after the commit.",
      );
  };
  return (
    <Button
      variant="outline"
      disabled={disabled || !push.canRun || push.running}
      onClick={run}
    >
      Commit and push
    </Button>
  );
}

function destination(target: PushTarget) {
  const pushed = pushDestination(target);
  return pushed && destinationName(pushed);
}
