import { useRef, useState } from "react";
import type { WorktreeStart } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { LabeledCheckbox } from "#web/components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "#web/components/ui/dialog.tsx";
import { useNewBranchDefaults } from "#web/features/worktrees/worktree-settings.ts";

export function NewWorktreeDialog({
  start,
  onCancel,
  onCreate,
}: {
  readonly start: WorktreeStart;
  readonly onCancel: () => void;
  readonly onCreate: (follow: boolean) => void;
}) {
  const defaults = useNewBranchDefaults();
  const [chosen, setChosen] = useState<boolean>();
  const follow = chosen ?? defaults.follow;
  const confirm = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={(open) => open || onCancel()}>
      <DialogContent
        className="max-w-100"
        finalFocus={false}
        initialFocus={confirm}
      >
        <div className="flex flex-col gap-4 p-4">
          <DialogTitle className="text-control font-semibold wrap-anywhere">
            Create worktree for {start.name}
          </DialogTitle>
          <LabeledCheckbox checked={follow} onCheckedChange={setChosen}>
            Switch after creating
          </LabeledCheckbox>
          <div className="flex justify-end gap-1.5">
            <Button onClick={onCancel} size="sm" variant="ghost">
              Cancel
            </Button>
            <Button
              disabled={defaults.loading}
              focusableWhenDisabled
              onClick={() => onCreate(follow)}
              ref={confirm}
              size="sm"
            >
              Create worktree
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
