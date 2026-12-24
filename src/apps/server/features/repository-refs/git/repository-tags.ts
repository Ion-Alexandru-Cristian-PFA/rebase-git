import type { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type {
  RefMissing,
  RepositoryTag,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type {
  CreateRepositoryTag,
  DeletedTag,
  DeleteRepositoryTags,
  ReadRepositoryTag,
  RepositoryTagAnnotation,
  RepositoryTagsDeleted,
  TagRejected,
} from "#contracts/repository-refs/repository-tags.contract.ts";
import {
  type GitCommandRunner,
  type GitFailed,
  isGitFailed,
  isGitRejection,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  isGitRejected,
  readRefTarget,
  readRefTargets,
  refCommand,
  requireValidRefName,
} from "#server/features/repository-refs/git/ref-git.ts";
import { deleteRemoteRefs } from "#server/features/repository-refs/git/remote-ref-deletes.ts";
import { rejectionFromGit } from "#server/repository/git-rejection.ts";

export async function createTag(
  git: GitCommandRunner,
  { name, target, message, worktreePath }: CreateRepositoryTag,
): Promise<RepositoryTag> {
  await requireValidTagName(git, worktreePath, name);
  if (message === undefined) {
    await requireUnsignedTagsAllowed(git, worktreePath);
    await writeTag(git, worktreePath, ["tag", "--no-sign", name, target]);
    return { name, target };
  }
  await writeTag(
    git,
    worktreePath,
    ["tag", "--annotate", "--file=-", name, target],
    message,
  );
  const object = await readRefTarget(git, worktreePath, tagRef(name));
  return object === undefined ? { name, target } : { name, target, object };
}

export async function deleteTags(
  git: GitCommandRunner,
  { tags, local, remote, worktreePath }: DeleteRepositoryTags,
): Promise<RepositoryTagsDeleted> {
  if (local) await requireTagObjects(git, worktreePath, tags);
  const { deleted, failure } =
    remote === undefined
      ? { deleted: tags }
      : await deleteRemoteRefs(
          git,
          worktreePath,
          remote,
          tags.map((tag) => ({
            ref: tagRef(tag.name),
            target: tag.object,
            source: tag,
          })),
        );
  if (local && deleted.length > 0)
    await deleteLocalTags(git, worktreePath, deleted);
  const names = deleted.map(({ name }) => name);
  if (failure === undefined) return { deleted: names };
  const rejected =
    failure._tag === "RemoteMoved"
      ? tagRejected("RemoteDiffers", failure.source.name)
      : failure;
  if (names.length === 0) throw rejected;
  return { deleted: names, failure: rejected };
}

async function requireTagObjects(
  git: GitCommandRunner,
  directory: string,
  tags: readonly DeletedTag[],
) {
  const refs = await readRefTargets(git, directory, ["refs/tags"]);
  for (const { name, object } of tags) {
    const current = refs.get(tagRef(name));
    if (current === undefined) throw refMissing(name);
    if (current !== object) throw tagRejected("Moved", name);
  }
}

async function deleteLocalTags(
  git: GitCommandRunner,
  directory: string,
  tags: readonly DeletedTag[],
) {
  try {
    await runRepositoryGit(git, directory, ["update-ref", "--stdin"], {
      ...refCommand,
      input: tags
        .map(({ name, object }) => `delete ${tagRef(name)} ${object}\n`)
        .join(""),
    });
  } catch (error) {
    if (!isGitRejected(error)) throw error;
    throw tagRejected(
      "Moved",
      /'refs\/tags\/([^']+)'/.exec(error.detail)?.[1] ?? tags[0]?.name,
    );
  }
}

export async function readTagAnnotation(
  git: GitCommandRunner,
  { name, worktreePath }: ReadRepositoryTag,
): Promise<RepositoryTagAnnotation> {
  const fields = [
    "%(refname)",
    "%(objecttype)",
    "%(objectname)",
    "%(*objectname)",
    "%(taggername)",
    "%(taggerdate:iso-strict)",
    "%(contents:signature)",
    "%(contents)",
  ];
  const output = await runRepositoryGit(
    git,
    worktreePath,
    [
      "for-each-ref",
      "--count=1",
      "--sort=refname",
      `--format=${fields.join("%00")}`,
      tagRef(name),
    ],
    refCommand,
  );
  const record = output.replace(/\n$/, "").split("\0");
  const [refname, type, object, target, tagger = "", date = ""] = record;
  const signature = record[6] ?? "";
  const contents = record.slice(7).join("\0");
  if (
    refname !== tagRef(name) ||
    type !== "tag" ||
    object === undefined ||
    target === undefined
  )
    throw refMissing(name);
  return {
    name,
    object,
    target,
    tagger: { name: tagger.slice(0, 512), date: date.slice(0, 64) },
    message: (contents.endsWith(signature) && signature.length > 0
      ? contents.slice(0, -signature.length)
      : contents
    )
      .trimEnd()
      .slice(0, 65_536),
    signed: signature.length > 0,
  };
}

async function requireValidTagName(
  git: GitCommandRunner,
  directory: string,
  name: string,
) {
  const invalid = tagRejected("InvalidName");
  if (name.startsWith("-")) throw invalid;
  await requireValidRefName(git, directory, tagRef(name), invalid);
}

async function requireUnsignedTagsAllowed(
  git: GitCommandRunner,
  directory: string,
) {
  const value = await runRepositoryGit(
    git,
    directory,
    ["config", "--type=bool", "--get", "tag.gpgSign"],
    { ...refCommand, exitCodes: [0, 1] },
  );
  if (value.trim() === "true") throw tagRejected("MessageRequired");
}

async function writeTag(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  message?: string,
) {
  try {
    await runRepositoryGit(
      git,
      directory,
      args,
      message === undefined ? refCommand : { ...refCommand, input: message },
    );
  } catch (error) {
    throw isGitFailed(error) ? tagWriteFailed(error) : error;
  }
}

function refMissing(name: string): RefMissing {
  return { _tag: "RefMissing", name };
}

function tagRef(name: string) {
  return `refs/tags/${name}`;
}

function tagRejected(
  reason: TagRejected["reason"],
  name?: string,
): TagRejected {
  return {
    _tag: "TagRejected",
    reason,
    ...(name === undefined ? {} : { name }),
  };
}

function tagWriteFailed(error: GitFailed): TagRejected | RepositoryRejected {
  return isGitRejection(error) && /already exists/.test(error.detail)
    ? tagRejected("Exists")
    : rejectionFromGit(error.detail);
}
