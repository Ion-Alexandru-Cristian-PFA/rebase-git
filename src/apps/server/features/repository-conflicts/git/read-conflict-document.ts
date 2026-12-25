import type {
  ConflictDocument,
  ConflictPath,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  type ConflictSnapshot,
  conflictFailed,
  requireConflict,
} from "#server/features/repository-conflicts/git/conflict-files.ts";
import {
  type ConflictBlock,
  type ConflictText,
  conflictExcerpts,
} from "#server/features/repository-conflicts/git/conflict-text.ts";

const textModes = new Set(["100644", "100755"]);
const excerptByteLimit = 1_000_000;

export async function readConflictDocument(
  git: GitCommandRunner,
  input: ConflictPath,
  edited?: ConflictBlock,
) {
  const snapshot = await requireConflict(git, input.worktreePath, input.path);
  requireTextOnBothSides(snapshot);
  return {
    file: snapshot.file,
    ...documentExcerpts(snapshot, edited),
  } satisfies ConflictDocument;
}

function requireTextOnBothSides({ stages, file }: ConflictSnapshot) {
  const sides = new Set(stages.map((stage) => stage.side));
  if (!sides.has("current") || !sides.has("incoming"))
    throw conflictFailed(
      "Unsupported",
      "Only files that exist on both sides can be merged line by line.",
    );
  if (stages.some((stage) => !textModes.has(stage.mode)))
    throw conflictFailed(
      "Unsupported",
      "Links and submodules can only be resolved as a whole file.",
    );
  if (file.stages.some((stage) => stage.binary))
    throw conflictFailed(
      "Unsupported",
      "Binary files can only be resolved as a whole file.",
    );
}

function documentExcerpts(
  { worktree, text }: ConflictSnapshot,
  edited: ConflictBlock | undefined,
) {
  if (worktree.identity === "missing") return { excerpts: [], whole: true };
  if (text === null)
    throw conflictFailed(
      "Unsupported",
      "The working file is not text. Resolve it as a whole file.",
    );
  const { content, blocks } = text;
  if (blocks.length > 0)
    return { excerpts: limitedExcerpts(text), whole: false };
  if (content.length === 0) return { excerpts: [], whole: true };
  if (content.length <= excerptByteLimit)
    return {
      excerpts: [{ line: 1, text: content.toString("utf8") }],
      whole: true,
    };
  if (edited === undefined)
    throw conflictFailed(
      "TooLarge",
      "This file is too large to show here. Check it in your editor, then mark it resolved.",
    );
  return {
    excerpts: limitedExcerpts({ ...text, blocks: [edited] }),
    whole: false,
  };
}

function limitedExcerpts(text: ConflictText) {
  const excerpts = conflictExcerpts(text);
  const bytes = excerpts.reduce(
    (total, { text }) => total + Buffer.byteLength(text),
    0,
  );
  if (bytes > excerptByteLimit)
    throw conflictFailed(
      "TooLarge",
      "These conflicts are too large to merge here. Resolve them in your editor or take a whole side.",
    );
  return excerpts;
}
