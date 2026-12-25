import {
  IconArrowsLeftRight,
  IconFileDiff,
  IconFileTime,
  IconFolder,
  IconGitCommit,
  IconHistory,
  IconListDetails,
  IconStack2,
  IconUserCode,
} from "@tabler/icons-react";
import { isReflogRef } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { lazyScreen } from "#web/components/ui/lazy-content.tsx";
import { isCommitInput } from "#web/features/commit-inspection/commit-input.ts";
import {
  compareTab,
  isCompareInput,
} from "#web/features/comparison/comparison.ts";
import { blameTab, isBlameInput } from "#web/features/file-blame/file-blame.ts";
import {
  fileHistoryTab,
  isFileHistoryInput,
} from "#web/features/file-history/file-history.ts";
import {
  editedPlanQuestion,
  isRebasePlanTarget,
} from "#web/features/rebase/rebase-plan.ts";
import { isStashInput } from "#web/features/stashes/stashes.ts";
import { isShowChangeInput } from "#web/features/working-changes/show-change.ts";
import type { WorkspacePanelDefinition } from "#web/features/workspace-panel/workspace-panel-model.ts";

export const workingChangesPanel = {
  acceptsInput: isShowChangeInput,
  Content: lazyScreen(() =>
    import("#web/features/working-changes/working-changes.tsx").then(
      (module) => ({ default: module.WorkingChangesPanel }),
    ),
  ),
  label: "Changes",
  icon: IconFileDiff,
} satisfies WorkspacePanelDefinition;

export const worktreeFilesPanel = {
  Content: lazyScreen(() =>
    import("#web/features/worktree-files/worktree-files-panel.tsx").then(
      (module) => ({ default: module.WorktreeFilesPanel }),
    ),
  ),
  label: "Files",
  icon: IconFolder,
} satisfies WorkspacePanelDefinition;

export const reflogPanel = {
  acceptsInput: isReflogRef,
  Content: lazyScreen(() =>
    import("#web/features/reflog/reflog-panel.tsx").then((module) => ({
      default: module.ReflogPanel,
    })),
  ),
  label: "Reflog",
  icon: IconHistory,
} satisfies WorkspacePanelDefinition;

export const rebasePanel = {
  acceptsInput: isRebasePlanTarget,
  unsaved: editedPlanQuestion,
  Content: lazyScreen(() =>
    import("#web/features/rebase/rebase-panel.tsx").then((module) => ({
      default: module.RebasePanel,
    })),
  ),
  label: "Rebase plan",
  icon: IconListDetails,
} satisfies WorkspacePanelDefinition;

export const commitInspectionPanel = {
  acceptsInput: isCommitInput,
  Content: lazyScreen(() =>
    import("#web/features/commit-inspection/commit-inspection.tsx").then(
      (module) => ({ default: module.CommitInspectionPanel }),
    ),
  ),
  label: "Commit",
  icon: IconGitCommit,
} satisfies WorkspacePanelDefinition;

const stashPanel = {
  acceptsInput: isStashInput,
  Content: lazyScreen(() =>
    import("#web/features/stashes/stash-panel.tsx").then((module) => ({
      default: module.StashPanel,
    })),
  ),
  label: "Stash",
  icon: IconStack2,
} satisfies WorkspacePanelDefinition;

export const fileHistoryPanel = {
  acceptsInput: isFileHistoryInput,
  instance: fileHistoryTab,
  Content: lazyScreen(() =>
    import("#web/features/file-history/file-history-panel.tsx").then(
      (module) => ({ default: module.FileHistoryPanel }),
    ),
  ),
  label: "File history",
  icon: IconFileTime,
} satisfies WorkspacePanelDefinition;

export const blamePanel = {
  acceptsInput: isBlameInput,
  instance: blameTab,
  Content: lazyScreen(() =>
    import("#web/features/file-blame/file-blame-panel.tsx").then((module) => ({
      default: module.FileBlamePanel,
    })),
  ),
  label: "Blame",
  icon: IconUserCode,
} satisfies WorkspacePanelDefinition;

export const comparePanel = {
  acceptsInput: isCompareInput,
  instance: compareTab,
  Content: lazyScreen(() =>
    import("#web/features/comparison/comparison-panel.tsx").then((module) => ({
      default: module.ComparisonPanel,
    })),
  ),
  label: "Compare",
  icon: IconArrowsLeftRight,
} satisfies WorkspacePanelDefinition;

const definitions = {
  commit: commitInspectionPanel,
  history: fileHistoryPanel,
  blame: blamePanel,
  compare: comparePanel,
  changes: workingChangesPanel,
  files: worktreeFilesPanel,
  reflog: reflogPanel,
  rebase: rebasePanel,
  stash: stashPanel,
} satisfies Record<string, WorkspacePanelDefinition>;

export type WorkspacePanelKind = keyof typeof definitions;
type PanelInput<Kind extends WorkspacePanelKind> =
  (typeof definitions)[Kind] extends {
    readonly acceptsInput: (input: unknown) => input is infer Input;
  }
    ? Input
    : never;
type InstanceKind = {
  [Kind in WorkspacePanelKind]: (typeof definitions)[Kind] extends {
    readonly instance: unknown;
  }
    ? Kind
    : never;
}[WorkspacePanelKind];
export type SingleWorkspacePanelKind = Exclude<
  WorkspacePanelKind,
  InstanceKind
>;
export type WorkspacePanelInputAction = {
  [Kind in SingleWorkspacePanelKind]: [PanelInput<Kind>] extends [never]
    ? never
    : {
        readonly type: "input";
        readonly kind: Kind;
        readonly input: PanelInput<Kind> | undefined;
      };
}[SingleWorkspacePanelKind];
export type WorkspacePanelOpenAction =
  | {
      [Kind in SingleWorkspacePanelKind]: {
        readonly type: "open";
        readonly kind: Kind;
        readonly input?: PanelInput<Kind>;
        readonly focus?: false;
      };
    }[SingleWorkspacePanelKind]
  | {
      [Kind in InstanceKind]: {
        readonly type: "open";
        readonly kind: Kind;
        readonly input: PanelInput<Kind>;
        readonly focus?: false;
      };
    }[InstanceKind];
export type WorkspacePanelReplaceAction = {
  [Kind in InstanceKind]: {
    readonly type: "replace";
    readonly kind: Kind;
    readonly previous: PanelInput<Kind>;
    readonly input: PanelInput<Kind>;
  };
}[InstanceKind];
export const workspacePanelDefinitions: Readonly<
  Record<WorkspacePanelKind, WorkspacePanelDefinition>
> = definitions;
export const workspacePanelKinds = Object.keys(
  definitions,
) as WorkspacePanelKind[];

export function isSingleKind(
  kind: WorkspacePanelKind,
): kind is SingleWorkspacePanelKind {
  return workspacePanelDefinitions[kind].instance === undefined;
}
