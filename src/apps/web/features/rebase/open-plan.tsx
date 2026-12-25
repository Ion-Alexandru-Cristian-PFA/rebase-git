import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import {
  editedPlanQuestion,
  type RebasePlanRequest,
  type RebasePlanTarget,
} from "#web/features/rebase/rebase-plan.ts";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { useWorktreeState } from "#web/platform/query/repository-scope.tsx";

export type OpenPlan = ReturnType<typeof useOpenPlan>;

export function useOpenPlan() {
  const { dispatch, state, store } = useWorkspacePanel();
  const head = useActiveHead();
  const [next, setNext] = useWorktreeState<RebasePlanTarget>();
  const question = editedPlanQuestion(state.inputs?.rebase);
  if (next !== undefined && question === undefined) setNext(undefined);
  const replace = (input: RebasePlanTarget) =>
    dispatch({ type: "open", kind: "rebase", input });
  return {
    question: next === undefined ? undefined : question,
    open: (plan: RebasePlanRequest) => {
      if (head === undefined) return;
      const target = { ...plan, id: crypto.randomUUID(), head };
      const edited = editedPlanQuestion(store.getSnapshot().inputs?.rebase);
      if (edited === undefined) return replace(target);
      dispatch({ type: "open", kind: "rebase" });
      setNext(target);
    },
    confirm: () => {
      if (next !== undefined) replace(next);
    },
    cancel: () => setNext(undefined),
  };
}

export function ReplacePlanConfirmation({ plan }: { readonly plan: OpenPlan }) {
  if (plan.question === undefined) return null;
  return (
    <ConfirmNotice
      action="Discard"
      onCancel={plan.cancel}
      onConfirm={plan.confirm}
      title={plan.question}
    />
  );
}
