import { isUtf8 } from "node:buffer";
import { createTwoFilesPatch } from "diff";
import { isObjectId } from "#contracts/git/git-values.contract.ts";
import type {
  ChangeDiff,
  LineEndings,
} from "#contracts/repository-comparison/repository-comparison.contract.ts";
import { fingerprint } from "#server/repository/comparison/fingerprint.ts";
import {
  diffByteLimit,
  previewByteLimit,
} from "#server/repository/comparison/read-blobs.ts";
import type { RepositoryFileContent } from "#server/repository/comparison/read-object-file.ts";

const patchTimeoutMilliseconds = 250;

export interface ChangeDiffSource {
  readonly previousPath?: string;
  readonly patch?: string | undefined;
  readonly whole?: boolean | undefined;
  readonly ignoreWhitespace?: boolean | undefined;
}

export function buildChangeDiff(
  path: string,
  base: string,
  before: RepositoryFileContent,
  after: RepositoryFileContent,
  {
    previousPath = path,
    patch,
    whole = false,
    ignoreWhitespace = false,
  }: ChangeDiffSource = {},
): ChangeDiff {
  const mime = imageMime(path);
  const largeFile = before.largeFile ?? after.largeFile;
  const kind: ChangeDiff["kind"] =
    before.mode === "conflict" || after.mode === "conflict"
      ? "conflict"
      : before.mode === "160000" || after.mode === "160000"
        ? "submodule"
        : before.largeFile === "missing" || after.largeFile === "missing"
          ? "missing"
          : before.bytes > diffByteLimit || after.bytes > diffByteLimit
            ? "large"
            : before.mode === "120000" || after.mode === "120000"
              ? "symlink"
              : mime !== null
                ? "image"
                : binary(before.content) || binary(after.content)
                  ? "binary"
                  : "text";
  const oldText = kind === "text" ? text(before) : "";
  const newText = kind === "text" ? text(after) : "";
  const textPatch =
    kind === "text"
      ? ((largeFile === undefined && !ignoreWhitespace ? patch : undefined) ??
        boundedPatch(previousPath, path, oldText, newText, ignoreWhitespace))
      : "";
  const partial =
    kind === "text" &&
    !whole &&
    (before.bytes > previewByteLimit || after.bytes > previewByteLimit);
  const diff: ChangeDiff = {
    path: path,
    kind: partial ? "partial" : kind,
    mime,
    revision: fingerprint(
      base,
      path,
      previousPath,
      before.identity,
      after.identity,
      before.largeFile ?? "",
      after.largeFile ?? "",
      revisionContent(before),
      revisionContent(after),
      ...(ignoreWhitespace ? ["whitespace ignored"] : []),
    ),
    beforeBytes: before.bytes,
    afterBytes: after.bytes,
    before:
      before.content === null || partial
        ? null
        : kind === "image"
          ? before.content.toString("base64")
          : kind === "text"
            ? oldText
            : null,
    after:
      after.content === null || partial
        ? null
        : kind === "image"
          ? after.content.toString("base64")
          : kind === "text"
            ? newText
            : null,
    patch: textPatch ?? "",
    ...changedMode(before.mode, after.mode),
    ...(kind === "text" ? changedLineEndings(oldText, newText) : {}),
    ...(kind === "missing"
      ? {
          largeFileCommits: [before, after].flatMap((side) =>
            side.largeFile === "missing" && side.largeFileCommit !== undefined
              ? [side.largeFileCommit]
              : [],
          ),
        }
      : {}),
  };
  if (textPatch === undefined || (!whole && payloadBytes(diff) > 900_000))
    return {
      ...diff,
      kind: "large" as const,
      before: null,
      after: null,
      patch: "",
      ...(textPatch === undefined ? {} : { showable: true as const }),
    };
  return diff;
}

function text(file: RepositoryFileContent) {
  return file.content?.toString("utf8") ?? "";
}

function revisionContent(file: RepositoryFileContent) {
  return isObjectId(file.identity) ? "" : (file.content ?? "");
}

function payloadBytes(diff: ChangeDiff) {
  return (
    Buffer.byteLength(diff.patch) +
    Buffer.byteLength(diff.before ?? "") +
    Buffer.byteLength(diff.after ?? "")
  );
}

export function isFileMode(mode: string) {
  return mode.startsWith("100");
}

function changedMode(before: string, after: string): Pick<ChangeDiff, "mode"> {
  return before !== after && isFileMode(before) && isFileMode(after)
    ? { mode: { before: before.slice(3), after: after.slice(3) } }
    : {};
}

function changedLineEndings(
  oldText: string,
  newText: string,
): Pick<ChangeDiff, "lineEndings"> {
  const before = lineEndings(oldText);
  const after = lineEndings(newText);
  return before === undefined || after === undefined || before === after
    ? {}
    : { lineEndings: { before, after } };
}

function lineEndings(content: string): LineEndings | undefined {
  const crlf = content.includes("\r\n");
  const lf = /(^|[^\r])\n/.test(content);
  return crlf ? (lf ? "mixed" : "CRLF") : lf ? "LF" : undefined;
}

function boundedPatch(
  previousPath: string,
  path: string,
  oldText: string,
  newText: string,
  ignoreWhitespace: boolean,
) {
  const patch = createTwoFilesPatch(
    previousPath,
    path,
    oldText,
    newText,
    "",
    "",
    {
      context: 3,
      timeout: patchTimeoutMilliseconds,
      ...(ignoreWhitespace ? { comparator: equalWithoutWhitespace } : {}),
    },
  );
  return patch && nameHunks(patch, oldText);
}

function nameHunks(patch: string, oldText: string) {
  const lines = oldText.split("\n");
  let searched = 0;
  let name = "";
  return patch.replace(/(?<=\n)@@ -(\d+)[^\n]*/g, (header, start: string) => {
    const first = Number(start) - 1;
    const found = lines
      .slice(searched, Math.max(searched, first))
      .findLast((line) => /^[\p{L}_$]/u.test(line));
    searched = Math.max(searched, first);
    if (found !== undefined) name = found.trimEnd().slice(0, 80);
    return name === "" ? header : `${header} ${name}`;
  });
}

function equalWithoutWhitespace(left: string, right: string) {
  return (
    left === right || left.replace(/\s+/g, "") === right.replace(/\s+/g, "")
  );
}

export function binary(content: Buffer | null) {
  return content !== null && (content.includes(0) || !isUtf8(content));
}

export function imageMime(path: string) {
  const extension = path.split(".").at(-1)?.toLowerCase();
  const types: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    avif: "image/avif",
    ico: "image/x-icon",
  };
  return types[extension ?? ""] ?? null;
}
