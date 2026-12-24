import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import {
  editedPlanQuestion,
  type RebasePlanTarget,
} from "#web/features/rebase/rebase-plan.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { useWorktreeState } from "#web/platform/query/repository-scope.tsx";

export type OpenPlan = ReturnType<typeof useOpenPlan>;

export function useOpenPlan() {
  const { dispatch, state, store } = useWorkspacePanel();
  const [next, setNext] = useWorktreeState<RebasePlanTarget>();
  const question = editedPlanQuestion(state.inputs?.rebase);
  if (next !== undefined && question === undefined) setNext(undefined);
  const replace = (input: RebasePlanTarget) =>
    dispatch({ type: "open", kind: "rebase", input });
  return {
    question: next === undefined ? undefined : question,
    open: (target: RebasePlanTarget) => {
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
      notice="rebase"
      action="Discard"
      onCancel={plan.cancel}
      onConfirm={plan.confirm}
      title={plan.question}
    />
  );
}
