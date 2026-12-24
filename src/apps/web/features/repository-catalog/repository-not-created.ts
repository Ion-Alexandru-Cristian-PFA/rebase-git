import type { RepositoryNotCreated } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import {
  gitMessage,
  type RequestFailure,
  rejection,
} from "#web/platform/query/request-failure.ts";

const reasons: Record<RepositoryNotCreated["reason"], string> = {
  MalformedPath: "Enter the full path of a folder.",
  DestinationNotEmpty: "This folder already exists and isn't empty.",
  InsideRepository: "This folder is already inside a Git repository.",
  InvalidBranch: "This isn't a valid branch name.",
  GitFailed: "Git couldn't finish.",
};

const causes: readonly (readonly [
  RegExp,
  (match: RegExpExecArray) => string,
])[] = [
  [
    /could not resolve host(?:name)?:? '?([^\s']+?)'?(?::|$|\s)/im,
    ([, host]) => `Couldn't find ${host}.`,
  ],
  [
    /(?:failed|couldn't) (?:to )?connect to (?:host )?(\S+)|connect to host (\S+)/i,
    ([, web, ssh]) => `Couldn't reach ${web ?? ssh}.`,
  ],
  [/permission denied \(/i, () => "The server refused your SSH key."],
  [
    /host key verification failed/i,
    () => "This server isn't in your SSH known hosts.",
  ],
  [
    /authentication failed|could not read (?:username|password)/i,
    () => "The server needs you to sign in.",
  ],
  [
    /repository not found|does not appear to be a git repository|repository '.*' (?:not found|does not exist)/i,
    () => "No repository at this address, or you can't access it.",
  ],
];

function summaryOf(detail: string) {
  for (const [pattern, summary] of causes) {
    const match = pattern.exec(detail);
    if (match !== null) return summary(match);
  }
  return undefined;
}

function withoutProgress(detail: string) {
  return detail
    .split(/[\r\n]+/)
    .filter(
      (line) =>
        !/^(?:Cloning into |remote: (?:Enumerating|Counting|Compressing|Total)|Receiving objects|Resolving deltas|Updating files)/.test(
          line,
        ),
    )
    .join("\n");
}

export function notCreatedMessage(
  failure: RequestFailure<{ readonly _tag: string }>,
) {
  const rejected = rejection(failure);
  if (rejected?._tag !== "RepositoryNotCreated") return undefined;
  const { reason, detail, leftover } = rejected as RepositoryNotCreated;
  const message =
    reason === "GitFailed" && detail !== undefined
      ? gitMessage(withoutProgress(detail), summaryOf(detail))
      : reasons[reason];
  return leftover === undefined
    ? message
    : `${message}\nGit left a partial folder at ${leftover}.`;
}
