import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { useCommands } from "#web/features/commands/commands.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  activeHead,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { usePush } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  needsRemoteChoice,
  pushChoices,
  pushLabel,
  resolvePushTarget,
  sameDestination,
} from "#web/features/remote-sync/push-target.ts";
import { useBranchSync } from "#web/features/remote-sync/use-branch-sync.ts";
import { usePull } from "#web/features/remote-sync/use-pull.ts";
import {
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import {
  AmendCheckbox,
  besideFields,
  CommitDescription,
  CommitSubject,
  commitActions,
  commitFields,
  LeftDraft,
  rowDescription,
  rowSubject,
  SubmitButton,
} from "#web/features/working-changes/components/commit-editor.tsx";
import { CommitProgress } from "#web/features/working-changes/components/commit-output.tsx";
import {
  EditStopControls,
  OperationForm,
  useEditedMessage,
} from "#web/features/working-changes/components/operation-form.tsx";
import {
  type CommitEditorView,
  type CommitForm,
  useCommitForm,
} from "#web/features/working-changes/hooks/use-commit-form.ts";
import {
  commitSubjectId,
  type WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { useShowPanel } from "#web/features/workspace-panel/api.ts";
import { cn } from "#web/lib/utils.ts";
import {
  RepositoryScopeProvider,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

export function CommitRow({
  view,
  writable,
}: {
  readonly view: CommitEditorView;
  readonly writable: boolean;
}) {
  const form = useCommitForm(view, writable);
  const submit = useRef<HTMLButtonElement>(null);
  useShortcut("submit", submit);
  const row = useRef<HTMLElement>(null);
  const edited = useEditedMessage(view.scope, form.idle);
  const showPanel = useShowPanel();
  const head = useActiveHead();
  useCommands(
    "commit",
    () =>
      form.canAmend
        ? [
            {
              id: "commit.amend",
              label: view.amend ? "Stop amending" : "Amend last commit",
              enabled: true,
              target: `${head?.branch}@${head?.commit}`,
              run: () => {
                showPanel({ type: "open", kind: "changes" });
                view.toggleAmend(!view.amend);
                requestAnimationFrame(() =>
                  row.current?.querySelector("input")?.focus(),
                );
              },
            },
          ]
        : [],
    { last: true },
  );
  const branch = head?.branch;
  const selected = useRepositoryScope();
  const [scope, setScope] = useState(selected);
  if (scope === undefined && selected !== undefined) setScope(selected);
  const { repositoryId, worktreePath } = view.scope;
  const { operation } = form;
  if (operation !== undefined && operation.phase !== "edit")
    return <OperationForm view={view} operation={operation} edited={edited} />;
  return (
    <section
      aria-label="Commit editor"
      ref={row}
      data-commit-editor
      className="@container/commit shrink-0 border-border border-t bg-background p-2"
    >
      <div className={commitFields}>
        <CommitSubject
          className={rowSubject}
          form={form}
          placeholder={
            branch === undefined ? "Commit message" : `Commit to ${branch}`
          }
        />
        <CommitDescription form={form} className={rowDescription} />
        <div className={cn(commitActions, besideFields)}>
          {view.committing === undefined ? (
            view.changes?.head === null ? null : (
              <AmendCheckbox form={form} view={view} label="Amend" />
            )
          ) : (
            <CommitProgress {...view.committing} />
          )}
          <LeftDraft left={view.leftDraft} />
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <RepositoryScopeProvider
              scope={scope && { ...scope, repositoryId, worktreePath }}
            >
              <CommitAndPush commit={view.commit} form={form} submit={submit} />
            </RepositoryScopeProvider>
            {operation === undefined ? null : (
              <EditStopControls view={view} operation={operation} />
            )}
            <SubmitButton form={form} ref={submit} />
          </div>
        </div>
      </div>
    </section>
  );
}

function pushSituation(
  refs: RepositoryRefs | undefined,
  worktreePath: string | undefined,
) {
  const branch = refs && activeHead(refs, worktreePath ?? "")?.branch;
  return JSON.stringify([worktreePath, resolvePushTarget(refs, branch)]);
}

function CommitAndPush({
  commit,
  form: {
    canCommit,
    needsSubject,
    canPush,
    draft,
    version,
    submit: goToSubject,
  },
  submit,
}: {
  readonly commit: WorkingChangesView["commit"];
  readonly form: CommitForm;
  readonly submit: RefObject<HTMLButtonElement | null>;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const worktreePath = useRepositoryScope()?.worktreePath ?? "";
  const { refs, read } = useScopedRepositoryRefs();
  const errorToast = useErrorToast();
  const pull = usePull();
  const push = usePush(pull);
  const branch = useActiveHead()?.branch;
  const target = resolvePushTarget(refs, branch);
  const statusToast = useStatusToast();
  const upstream = target?.upstream;
  const behind = upstream === undefined || upstream.gone ? 0 : upstream.behind;
  const { comparing, recheck, rewritten, unchecked } = useBranchSync(
    pull,
    push,
  );
  const [asked, setAsked] = useState<string>();
  const [refused, setRefused] = useState<string>();
  const situation = pushSituation(refs, worktreePath);
  const request = JSON.stringify([situation, version]);
  const ask = () =>
    unchecked
      ? void recheck().then(() => setAsked(request))
      : setAsked(request);
  const refuse = useEffectEvent(() => {
    if (target === undefined || upstream === undefined || behind === 0) return;
    setRefused(request);
    statusToast.choose(
      "push",
      `Nothing committed · Couldn't compare with ${destinationName(upstream.destination)}`,
      [
        {
          label: "Retry",
          run: () => {
            statusToast.close("push");
            ask();
          },
        },
      ],
      (now) => pushSituation(now.refs, now.worktreePath) === situation,
    );
  });
  useEffect(() => {
    if (asked === undefined || (asked === request && comparing)) return;
    if (asked === request) {
      if (unchecked) refuse();
      else button.current?.click();
    }
    setAsked(undefined);
  }, [asked, comparing, request, unchecked]);
  const withdraw = useEffectEvent(() => statusToast.close("push"));
  useEffect(() => {
    if (refused === undefined || refused === request) return;
    withdraw();
    setRefused(undefined);
  }, [refused, request]);
  const possible = target !== undefined && canPush && !rewritten;
  const titled = draft.subject.trim() !== "";
  const control = possible && !titled ? submit : button;
  useShortcut("commitAndPush", control, (_, event) => {
    if (!canCommit && !needsSubject) return;
    const outside =
      event?.target instanceof Element &&
      event.target.closest("[data-commit-editor]") === null;
    if (outside) document.getElementById(commitSubjectId)?.focus();
    else if (needsSubject) goToSubject();
    else if (comparing || unchecked) ask();
    else button.current?.click();
  });
  if (!possible || !titled) return null;
  const run = async () => {
    const committed = await commit();
    if (committed === undefined) return;
    const fresh = await read();
    const head = fresh && activeHead(fresh, worktreePath);
    const next = resolvePushTarget(fresh, branch);
    if (
      head?.branch === branch &&
      head?.commit === committed &&
      next !== undefined &&
      sameDestination(next, target)
    ) {
      if (next.upstream?.gone === false && next.upstream.behind > 0) {
        push.pullAndPush(next);
      } else if (needsRemoteChoice(next)) {
        const [main, ...others] = pushChoices(next).map((to) => ({
          label: pushLabel(to),
          run: () => push.push(to, fresh, committed),
        }));
        if (main !== undefined)
          statusToast.choose(
            "push",
            `Committed ${committed.slice(0, 8)}`,
            [main, ...others],
            (now) =>
              activeHead(now.refs, now.worktreePath ?? "")?.commit ===
              committed,
          );
      } else push.push(next, fresh, committed);
    } else
      errorToast.show(
        "push",
        "Couldn't confirm where to push after the commit.",
      );
  };
  const pushable = push.canRun && !push.running && !comparing;
  return (
    <Button
      ref={button}
      aria-keyshortcuts={shortcutAria("commitAndPush")}
      data-command-target={JSON.stringify([version, branch, pushLabel(target)])}
      variant="outline"
      disabled={!pushable || !canCommit}
      onClick={unchecked ? ask : run}
    >
      Commit and push
    </Button>
  );
}
