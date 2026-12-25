import { isObjectId } from "#contracts/git/git-values.contract.ts";

export type CommitMatch =
  | {
      readonly _tag: "Changes";
      readonly text: string;
      readonly paths: readonly string[];
    }
  | { readonly _tag: "Message"; readonly text: string };

export interface CommitFocus {
  readonly oid: string;
  readonly path: string;
  readonly lines: { readonly start: number; readonly end: number };
}

export type CommitInput =
  | string
  | { readonly oid: string; readonly match: CommitMatch }
  | CommitFocus;

export function isCommitInput(input: unknown): input is CommitInput {
  return (
    isObjectId(input) ||
    (typeof input === "object" &&
      input !== null &&
      "oid" in input &&
      isObjectId(input.oid) &&
      (("match" in input && isCommitMatch(input.match)) ||
        ("path" in input &&
          typeof input.path === "string" &&
          "lines" in input &&
          isLines(input.lines))))
  );
}

export function commitInputOid(input: unknown) {
  if (!isCommitInput(input)) return undefined;
  return typeof input === "string" ? input : input.oid;
}

function isCommitMatch(match: unknown): match is CommitMatch {
  return (
    typeof match === "object" &&
    match !== null &&
    "_tag" in match &&
    "text" in match &&
    typeof match.text === "string" &&
    (match._tag === "Message" ||
      (match._tag === "Changes" &&
        "paths" in match &&
        Array.isArray(match.paths) &&
        match.paths.every((path) => typeof path === "string")))
  );
}

function isLines(lines: unknown): lines is CommitFocus["lines"] {
  return (
    typeof lines === "object" &&
    lines !== null &&
    "start" in lines &&
    Number.isInteger(lines.start) &&
    "end" in lines &&
    Number.isInteger(lines.end)
  );
}
