import { BranchDetailsApi } from "#contracts/branch-details/branch-details.contract.ts";
import { BranchSettlingApi } from "#contracts/branch-settling/branch-settling.contract.ts";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { EnvironmentRoute } from "#contracts/environment-connection/environment-route.contract.ts";
import { FileHistoryApi } from "#contracts/file-history/file-history.contract.ts";
import { PullRequestsApi } from "#contracts/pull-requests/pull-requests.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { CompareApi } from "#contracts/repository-comparison/compare-revisions.contract.ts";
import { RepositoryConflictsApi } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import { RepositoryPushApi } from "#contracts/repository-push/repository-push.contract.ts";
import { RepositoryReflogApi } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryTagsApi } from "#contracts/repository-refs/repository-tags.contract.ts";
import { RepositoryStashesApi } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { RepositoryWorktreesApi } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";

export interface McpTool {
  readonly name: string;
  readonly effect: "read" | "write" | "destructive";
  readonly route: EnvironmentRoute;
  readonly description: string;
}

const tool =
  (effect: McpTool["effect"]) =>
  (name: string, route: EnvironmentRoute, description: string): McpTool => ({
    name,
    effect,
    route,
    description,
  });
const reads = tool("read");
const writes = tool("write");
const destroys = tool("destructive");

export const mcpInstructions = `Rebase is a Git client the user has open. These tools act in it, and the user sees every change at once.

Start with list_repositories for the repositoryId. worktreePath is the folder of the checkout to act in: the repository path, or another worktree from read_refs. If a repository is not listed, add it with add_repository.

Commands take the commit or revision you last read and are refused when it moved. Read again and check that the command still does what the user wants before you repeat it. Never repeat a force push, reset, delete or discard on the new state without asking the user.

A refusal with a fingerprint needs the user's consent: it says what would be lost. For push_tags it warns that the tags would publish commits the remote does not have yet, with their count when known. Send the fingerprint back only after the user agrees to exactly that.

The sidebar can show local branches in named groups. Use read_branch_details and group_branches to organise them.`;

export const mcpTools: readonly McpTool[] = [
  reads(
    "list_repositories",
    RepositoryCatalogApi.list,
    "Lists the repositories in Rebase with their id and path.",
  ),
  writes(
    "add_repository",
    RepositoryCatalogApi.remember,
    "Adds the Git repository in a folder to Rebase and returns its id.",
  ),
  reads(
    "read_refs",
    RepositoryRefsApi.read,
    "Reads local and remote branches, tags and worktrees with their commits, upstreams and settled state.",
  ),
  reads(
    "read_branch_details",
    BranchDetailsApi.read,
    "Reads each local branch's group and when it was created, the groups in their order, and the default branch as trunk.",
  ),
  writes(
    "group_branches",
    BranchDetailsApi.group,
    "Puts local branches in a named group, or takes them out with group null. A new name creates the group. To rename a group, send all its branches with renames set to the old name, so it keeps its place. Names of branches that do not exist are skipped.",
  ),
  writes(
    "settle_branches",
    BranchSettlingApi.settle,
    "Moves finished branches to Settled, or back with settled false. Deletes nothing.",
  ),
  writes(
    "checkout",
    RepositoryRefsApi.checkout,
    "Checks out a branch, tag or commit in the worktree.",
  ),
  writes(
    "create_branch",
    RepositoryBranchesApi.create,
    "Creates a branch at a commit. inWorktree true gives it its own folder, false only creates it; leave it out to follow the user's setting. When it got a folder, worktreePath is the place to work on it. What the user has open does not change.",
  ),
  writes(
    "rename_branch",
    RepositoryBranchesApi.rename,
    "Renames a local branch. It stays in its group. expectedTarget is the target of the branch from read_refs; leave it out only for a branch without commits.",
  ),
  writes(
    "set_branch_upstream",
    RepositoryBranchesApi.setUpstream,
    "Sets the remote branch a local branch follows, or null to follow none.",
  ),
  reads(
    "read_unmerged_commits",
    RepositoryBranchesApi.unmerged,
    "Lists the commits that would be lost by deleting branches.",
  ),
  destroys(
    "delete_branches",
    RepositoryBranchesApi.delete,
    "Deletes local branches, remote branches or both. Unmerged branches are kept and returned, unless force is true or reviewed lists them. Set either only after the user agrees to lose their commits.",
  ),
  writes(
    "restore_branches",
    RepositoryBranchesApi.restore,
    "Brings back deleted local branches from what delete_branches returned.",
  ),
  writes(
    "create_tag",
    RepositoryTagsApi.create,
    "Creates a tag at a commit, annotated when it has a message.",
  ),
  destroys(
    "delete_tags",
    RepositoryTagsApi.delete,
    "Deletes tags locally, on a remote or both.",
  ),
  reads(
    "read_changes",
    RepositoryChangesApi.read,
    "Reads staged and unstaged files, and the revision that stage, commit and stash commands need. amend true includes the last commit.",
  ),
  reads(
    "read_change_diff",
    RepositoryChangesApi.diff,
    "Reads the diff of one staged or unstaged file.",
  ),
  destroys(
    "update_changes",
    RepositoryChangesApi.mutate,
    "Stages, unstages or discards files or lines. Discarding returns what undo_discard needs.",
  ),
  writes(
    "undo_discard",
    RepositoryChangesApi.undoDiscard,
    "Brings back changes that update_changes discarded.",
  ),
  destroys(
    "commit",
    RepositoryChangesApi.commit,
    "Commits the staged changes, or every change in the worktree when nothing is staged. amend true replaces the last commit and adds only staged changes.",
  ),
  reads(
    "inspect_commit",
    CommitInspectionApi.inspect,
    "Reads a commit's message, author, parents and changed files.",
  ),
  reads(
    "read_commit_diff",
    CommitInspectionApi.inspectDiff,
    "Reads the diff of one file in a commit.",
  ),
  destroys(
    "restore_files",
    CommitInspectionApi.restore,
    "Puts files back in the worktree as they were in a commit or its parent.",
  ),
  reads(
    "read_file_history",
    FileHistoryApi.read,
    "Lists the commits that changed a file, following renames.",
  ),
  reads(
    "compare_revisions",
    CompareApi.compare,
    "Compares two branches, tags or commits: the commits that to has and from does not, and the files changed in to since base, usually their common ancestor.",
  ),
  reads(
    "read_compare_diff",
    CompareApi.diff,
    "Reads the diff of one file from compare_revisions. Send its to as oid and its base as parentOid; leave parentOid out only when base is null, or you get only the last commit.",
  ),
  reads(
    "read_operation",
    RepositoryOperationsApi.read,
    "Reads the merge, rebase, cherry-pick or revert in progress, and the revision continue_operation needs.",
  ),
  destroys(
    "start_operation",
    RepositoryOperationsApi.start,
    "Merges into, rebases, cherry-picks onto or reverts on the checked out branch. Stops at conflicts.",
  ),
  destroys(
    "continue_operation",
    RepositoryOperationsApi.execute,
    "Continues, skips or aborts the operation in progress.",
  ),
  destroys(
    "undo_operation",
    RepositoryOperationsApi.undo,
    "Moves the branch back to where it was before an operation, using the moved value the operation returned.",
  ),
  reads(
    "list_conflicts",
    RepositoryConflictsApi.list,
    "Lists files with conflicts.",
  ),
  reads(
    "read_conflict",
    RepositoryConflictsApi.document,
    "Reads one conflicted file with both sides and its revision.",
  ),
  destroys(
    "edit_conflict",
    RepositoryConflictsApi.edit,
    "Replaces lines of a conflicted file.",
  ),
  destroys(
    "choose_conflict_side",
    RepositoryConflictsApi.choose,
    "Resolves whole files with the current or incoming side, or by deleting them.",
  ),
  destroys(
    "choose_conflict_name",
    RepositoryConflictsApi.chooseRename,
    "Resolves a rename conflict by keeping one name or both.",
  ),
  destroys(
    "restart_conflict",
    RepositoryConflictsApi.restore,
    "Puts the conflict markers of a file back, dropping its edits.",
  ),
  writes(
    "resolve_conflict",
    RepositoryConflictsApi.stage,
    "Marks a conflicted file as resolved.",
  ),
  destroys(
    "fetch",
    RepositoryPullApi.fetch,
    "Fetches from the remote of a branch, or from a named remote. May remove remote branches that are gone there, and settled branches the user chose to delete after some days.",
  ),
  destroys(
    "pull",
    RepositoryPullApi.pull,
    "Brings a branch up to its upstream as last fetched, so call fetch first. Without a strategy it uses the one set in Git, which can rebase local commits. Stops at conflicts.",
  ),
  destroys(
    "push",
    RepositoryPushApi.push,
    "Pushes a branch. ForceWithLease overwrites the remote branch when it is still at expectedOid.",
  ),
  destroys("push_tags", RepositoryPushApi.pushTags, "Pushes tags to a remote."),
  reads(
    "read_reflog",
    RepositoryReflogApi.read,
    "Reads where HEAD or a branch pointed before. Use it to find lost commits.",
  ),
  destroys(
    "reset_branch",
    RepositoryReflogApi.reset,
    "Moves the checked out branch to a commit: soft keeps changes staged, mixed keeps them unstaged, hard drops them.",
  ),
  reads("list_stashes", RepositoryStashesApi.list, "Lists stashes."),
  reads(
    "read_stash",
    RepositoryStashesApi.contents,
    "Lists the files in a stash.",
  ),
  writes(
    "save_stash",
    RepositoryStashesApi.save,
    "Stashes files. into adds them to an existing stash, null makes a new one.",
  ),
  destroys(
    "apply_stash",
    RepositoryStashesApi.apply,
    "Applies a stash to the worktree, and removes it with drop true.",
  ),
  destroys("drop_stash", RepositoryStashesApi.drop, "Deletes a stash."),
  writes(
    "restore_stash",
    RepositoryStashesApi.restore,
    "Brings back a dropped stash from its commit and subject.",
  ),
  reads(
    "read_worktrees",
    RepositoryWorktreesApi.status,
    "Counts the changed files in every worktree.",
  ),
  writes(
    "create_worktree",
    RepositoryWorktreesApi.create,
    "Gives an existing or new branch its own folder, with a copy of the ignored files, and returns the folder as worktreePath. Leave path out to use the repository's worktree folder. A branch that is checked out in the repository's main folder moves with its uncommitted changes, and the main folder goes to the default branch, returned as mainBranch. stash is returned when the changes could not be applied and are kept there.",
  ),
  destroys(
    "remove_worktree",
    RepositoryWorktreesApi.remove,
    "Deletes a worktree's folder. Its branch stays.",
  ),
  reads(
    "list_pull_requests",
    PullRequestsApi.list,
    "Lists pull requests with their branch, state and checks.",
  ),
  writes(
    "link_pull_request",
    PullRequestsApi.link,
    "Shows a pull request on a branch, or stops showing it with linked false.",
  ),
];
