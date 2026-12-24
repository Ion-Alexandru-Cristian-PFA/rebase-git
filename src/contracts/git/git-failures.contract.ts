import { z } from "zod";

const maximumDetailLength = 16_384;
const detailStartLength = 2_048;
const omitted = "\n…\n";

export const RepositoryRejected = z.object({
  _tag: z.literal("RepositoryRejected"),
  reason: z.enum([
    "Missing",
    "FolderMissing",
    "Busy",
    "Incompatible",
    "GitFailed",
    "IdentityMissing",
    "IdentityBlank",
    "LfsMissing",
    "SigningUnavailable",
    "SigningLocked",
  ]),
  detail: z.string().max(maximumDetailLength),
});
export type RepositoryRejected = z.infer<typeof RepositoryRejected>;

export function boundedDetail(detail: string) {
  if (detail.length <= maximumDetailLength) return detail;
  const endLength = maximumDetailLength - detailStartLength - omitted.length;
  return `${detail.slice(0, detailStartLength)}${omitted}${detail.slice(-endLength)}`;
}

export function repositoryRejected(
  reason: RepositoryRejected["reason"],
  detail: string,
): RepositoryRejected {
  return {
    _tag: "RepositoryRejected",
    reason,
    detail: boundedDetail(detail),
  };
}
