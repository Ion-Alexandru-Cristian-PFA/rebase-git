import { IconChevronDown } from "@tabler/icons-react";
import { useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  activeHead,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { PublishMenu } from "#web/features/remote-sync/publish-menu.tsx";
import { usePush } from "#web/features/remote-sync/push.tsx";
import {
  type PushTarget,
  publishChoices,
  resolvePushTarget,
  sameDestination,
} from "#web/features/remote-sync/push-target.ts";
import { usePull } from "#web/features/remote-sync/use-pull.ts";
import {
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import {
  AmendCheckbox,
  type CommitEditorView,
  CommitSubject,
  maximumDescription,
  PreparedMessage,
  useCommitForm,
} from "#web/features/working-changes/components/commit-editor.tsx";
import { CommitProgress } from "#web/features/working-changes/components/commit-output.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import {
  RepositoryScopeProvider,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

export function CommitRow({
  view: changesView,
  writable,
}: {
  readonly view: CommitEditorView;
  readonly writable: boolean;
}) {
  const [describing, setDescribing] = useState(false);
  const view = {
    ...changesView,
    commit: async () => {
      const committed = await changesView.commit();
      if (committed !== undefined) setDescribing(false);
      return committed;
    },
  };
  const form = useCommitForm(view, writable);
  const { draft, editDraft } = form;
  const branch = useActiveHead()?.branch;
  const selected = useRepositoryScope();
  const [scope, setScope] = useState(selected);
  if (scope === undefined && selected !== undefined) setScope(selected);
  const { repositoryId, worktreePath } = view.scope;
  if (form.preparedMessage !== null)
    return <PreparedMessage>{form.preparedMessage}</PreparedMessage>;
  return (
    <section
      aria-label="Commit editor"
      className="@container/commit shrink-0 border-border border-t bg-background p-2.5"
      onBlur={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          draft.subject === "" &&
          draft.description === ""
        )
          setDescribing(false);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1 @max-[34rem]/commit:basis-full">
          <CommitSubject
            form={form}
            onFocus={() => setDescribing(true)}
            placeholder={
              branch === undefined ? "Commit message" : `Commit to ${branch}`
            }
          />
        </div>
        {describing || draft.description !== "" ? (
          <textarea
            aria-label="Commit description"
            placeholder="Description"
            className="field-sizing-content max-h-[min(12rem,20cqh)] order-last min-h-14 w-full resize-none rounded-control border border-input bg-field px-[calc(--spacing(3)-1px)] py-1.5 text-control text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            value={draft.description}
            readOnly={form.fieldsReadOnly}
            maxLength={maximumDescription}
            onKeyDown={form.onFieldKeyDown}
            onChange={(event) =>
              editDraft({ ...draft, description: event.target.value })
            }
          />
        ) : null}
        {view.committing === undefined ? (
          <AmendCheckbox form={form} view={view} label="Amend" />
        ) : (
          <CommitProgress {...view.committing} />
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <RepositoryScopeProvider
            scope={scope && { ...scope, repositoryId, worktreePath }}
          >
            <CommitAndPush
              commit={view.commit}
              disabled={!form.canCommit || view.amend}
            />
          </RepositoryScopeProvider>
          <Button
            aria-keyshortcuts={shortcutAria("submit")}
            className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
            disabled={!form.canCommit}
            onClick={view.commit}
          >
            {form.count === 0 && !view.amend && !view.committing
              ? "Commit"
              : form.label}
            <ShortcutKeys
              className="hidden @min-[44rem]/commit:inline"
              name="submit"
            />
          </Button>
        </div>
      </div>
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
  const push = usePush(pull);
  const branch = useActiveHead()?.branch;
  const target = resolvePushTarget(refs, branch);
  if (target === undefined) return null;
  const behind =
    target.upstream !== undefined &&
    !target.upstream.gone &&
    target.upstream.behind > 0;
  const choices = publishChoices(target);
  const run = async (chosen: PushTarget) => {
    const committed = await commit();
    if (committed === undefined) return;
    const fresh = await read();
    const head = fresh && activeHead(fresh, worktreePath);
    const resolved = resolvePushTarget(fresh, branch);
    const next =
      resolved &&
      publishChoices(resolved).find((choice) =>
        sameDestination(choice, chosen),
      );
    if (
      head?.branch === branch &&
      head?.commit === committed &&
      next !== undefined
    )
      push.push(next, fresh, committed);
    else
      errorToast.show(
        "push",
        "Couldn't confirm where to push after the commit.",
      );
  };
  const unavailable = disabled || behind || !push.canRun || push.running;
  if (choices.length > 1)
    return (
      <PublishMenu
        choices={choices}
        onPublish={run}
        trigger={
          <Button variant="outline" disabled={unavailable}>
            Commit and push
            <IconChevronDown aria-hidden="true" className="size-3.5" />
          </Button>
        }
      />
    );
  return (
    <Button
      variant="outline"
      disabled={unavailable}
      onClick={() => run(target)}
    >
      {behind ? "Pull before pushing" : "Commit and push"}
    </Button>
  );
}
