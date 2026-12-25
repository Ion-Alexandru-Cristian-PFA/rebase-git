import { z } from "zod";
import {
  repositoryCommand,
  repositoryQuery,
} from "#contracts/environment-connection/environment-route.contract.ts";
import {
  ObjectId,
  RepositoryPath,
  WorktreeScope,
} from "#contracts/git/git-values.contract.ts";

const Revision = z.string().max(128);

export const ConflictSide = z.enum(["base", "current", "incoming"]);
export type ConflictSide = z.infer<typeof ConflictSide>;

export const ConflictKind = z.enum([
  "both-modified",
  "both-added",
  "both-deleted",
  "deleted-in-current",
  "deleted-in-incoming",
  "added-in-current",
  "added-in-incoming",
]);
export type ConflictKind = z.infer<typeof ConflictKind>;

export const WholeFileChoice = z.enum(["current", "incoming", "delete"]);
export type WholeFileChoice = z.infer<typeof WholeFileChoice>;

export const SideLabel = z.discriminatedUnion("_tag", [
  z.object({
    _tag: z.literal("Branch"),
    name: z.string(),
    replayed: z.int().nonnegative(),
  }),
  z.object({ _tag: z.literal("Commit"), subject: z.string() }),
  z.object({ _tag: z.literal("Revert"), subject: z.string() }),
  z.object({ _tag: z.literal("Stash") }),
  z.object({ _tag: z.literal("Unknown") }),
]);
export type SideLabel = z.infer<typeof SideLabel>;

export const ConflictSides = z.object({
  base: ObjectId.nullable(),
  current: SideLabel,
  incoming: SideLabel,
});
export type ConflictSides = z.infer<typeof ConflictSides>;

export const ConflictStage = z.object({
  side: ConflictSide,
  bytes: z.int().nonnegative(),
  binary: z.boolean(),
});
export type ConflictStage = z.infer<typeof ConflictStage>;

export const ConflictFile = z.object({
  path: RepositoryPath,
  revision: Revision,
  kind: ConflictKind,
  stages: z.array(ConflictStage).readonly(),
  openRegions: z.int().nonnegative(),
  choices: z.array(WholeFileChoice).readonly(),
});
export type ConflictFile = z.infer<typeof ConflictFile>;

export const ConflictRename = z.object({
  from: RepositoryPath,
  current: RepositoryPath,
  incoming: RepositoryPath,
  revision: Revision,
});
export type ConflictRename = z.infer<typeof ConflictRename>;

export const ResolvedConflict = z.object({
  path: RepositoryPath,
  revision: Revision,
});
export type ResolvedConflict = z.infer<typeof ResolvedConflict>;

export const ConflictList = z.object({
  sides: ConflictSides,
  files: z.array(ConflictFile).readonly(),
  renames: z.array(ConflictRename).readonly(),
  resolved: z.array(ResolvedConflict).readonly(),
});
export type ConflictList = z.infer<typeof ConflictList>;

export const ConflictImages = z.object({
  mime: z.string(),
  sides: z
    .array(z.object({ side: ConflictSide, content: z.string().nullable() }))
    .readonly(),
});
export type ConflictImages = z.infer<typeof ConflictImages>;

const LineNumber = z.int().gt(0);

export const ConflictExcerpt = z.object({
  line: LineNumber,
  text: z.string(),
});
export type ConflictExcerpt = z.infer<typeof ConflictExcerpt>;

export const ConflictDocument = z.object({
  file: ConflictFile,
  excerpts: z.array(ConflictExcerpt).readonly(),
  whole: z.boolean(),
});
export type ConflictDocument = z.infer<typeof ConflictDocument>;

export const ConflictPath = z.object({
  ...WorktreeScope.shape,
  path: RepositoryPath,
});
export type ConflictPath = z.infer<typeof ConflictPath>;

export const EditConflict = z.object({
  ...ConflictPath.shape,
  revision: Revision,
  line: LineNumber,
  count: z.int().nonnegative(),
  text: z.string(),
});
export type EditConflict = z.infer<typeof EditConflict>;

export const ChooseConflict = z.object({
  ...WorktreeScope.shape,
  files: z
    .array(z.object({ path: RepositoryPath, revision: Revision }))
    .min(1)
    .readonly(),
  choice: WholeFileChoice,
});
export type ChooseConflict = z.infer<typeof ChooseConflict>;

export const StageConflict = z.object({
  ...ConflictPath.shape,
  revision: Revision,
  allowMarkers: z.boolean(),
});
export type StageConflict = z.infer<typeof StageConflict>;

export const RenameChoice = z.enum(["current", "incoming", "both"]);
export type RenameChoice = z.infer<typeof RenameChoice>;

export const ChooseRename = z.object({
  ...ConflictPath.shape,
  revision: Revision,
  choice: RenameChoice,
});
export type ChooseRename = z.infer<typeof ChooseRename>;

export const RestoreConflict = z.object({
  ...ConflictPath.shape,
  revision: Revision,
});
export type RestoreConflict = z.infer<typeof RestoreConflict>;

export const ConflictFailure = z.object({
  _tag: z.literal("ConflictFailed"),
  reason: z.enum(["Missing", "Stale", "Unsupported", "Markers", "TooLarge"]),
  detail: z.string().max(2048),
});
export type ConflictFailure = z.infer<typeof ConflictFailure>;

export const RepositoryConflictsApi = {
  list: repositoryQuery("repositories/conflicts/list", {
    request: WorktreeScope,
    success: ConflictList,
    failure: ConflictFailure,
  }),
  document: repositoryQuery("repositories/conflicts/document", {
    request: ConflictPath,
    success: ConflictDocument,
    failure: ConflictFailure,
  }),
  images: repositoryQuery("repositories/conflicts/images", {
    request: ConflictPath,
    success: ConflictImages.nullable(),
    failure: ConflictFailure,
  }),
  edit: repositoryCommand("repositories/conflicts/edit", {
    request: EditConflict,
    success: ConflictDocument,
    failure: ConflictFailure,
  }),
  choose: repositoryCommand("repositories/conflicts/choose", {
    request: ChooseConflict,
    success: ConflictList,
    failure: ConflictFailure,
  }),
  chooseRename: repositoryCommand("repositories/conflicts/choose-rename", {
    request: ChooseRename,
    success: ConflictList,
    failure: ConflictFailure,
  }),
  restore: repositoryCommand("repositories/conflicts/restore", {
    request: RestoreConflict,
    success: ConflictList,
    failure: ConflictFailure,
  }),
  stage: repositoryCommand("repositories/conflicts/stage", {
    request: StageConflict,
    success: ConflictList,
    failure: ConflictFailure,
  }),
};
